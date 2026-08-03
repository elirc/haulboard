import {
  isFinalStatus,
  OWN_FLEET,
  type AssignRouteInput,
  type CreateRouteInput,
  type ListRoutesQuery,
  type Page,
  type SetRouteStopsInput,
  type StartRouteInput,
} from '@haulboard/contracts';
import type { DriverAssignment, Prisma, RouteStop } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { ConflictError, InvalidInputError, NotFoundError } from '../../platform/http/errors';
import { afterCursor, toPage } from '../../platform/http/pagination';
import { OutboxService } from '../../platform/outbox/outbox.service';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { UserDirectoryService } from '../identity/user-directory.service';
import { LegDirectoryService, type LegRef } from '../shipments/leg-directory.service';
import { isUniqueViolation } from '../warehouses/db-errors';
import { WarehousesService } from '../warehouses/warehouses.service';
import { dayIn, formatDay, parseDay } from './days';
import { DriversService } from './drivers.service';
import {
  routeFields,
  type RouteRow,
  type RouteWithDriver,
  type RouteWithStops,
} from './fleet-views';
import { lockPlanning } from './planning-lock';

const inOrder = { orderBy: { position: 'asc' } } as const;
const draftFields = {
  assignment: true,
  stops: inOrder,
  warehouse: { select: { timeZone: true } },
} satisfies Prisma.RouteInclude;

type DraftRoute = Prisma.RouteGetPayload<{ include: typeof draftFields }>;

/**
 * Routes that a dispatcher arranges by hand. Every change takes the whole list or the
 * whole assignment, and the version that the dispatcher was looking at. Once a route has
 * started, it no longer changes here.
 */
@Injectable()
export class RoutesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly drivers: DriversService,
    private readonly legs: LegDirectoryService,
    private readonly users: UserDirectoryService,
    private readonly warehouses: WarehousesService,
    private readonly outbox: OutboxService,
  ) {}

  async create(auth: AuthContext, input: CreateRouteInput): Promise<RouteWithStops> {
    const { warehouseId, name, day } = input;
    const warehouse = await this.warehouses.get(warehouseId);
    try {
      const { id } = await this.prisma.client.route.create({
        data: {
          warehouseId,
          name,
          day: parseDay(day),
          createdById: auth.kind === 'user' ? auth.actorId : null,
        },
      });
      return await this.get(id);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictError(
          `${warehouse.code} already has a route "${name}" on ${day}`,
          'route_exists',
        );
      }
      throw error;
    }
  }

  async list(query: ListRoutesQuery): Promise<Page<RouteWithDriver>> {
    const { day, warehouseId, status, cursor, limit } = query;
    const rows = await this.prisma.client.route.findMany({
      where: { day: parseDay(day), warehouseId, status, ...afterCursor(cursor) },
      include: routeFields,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const { items, nextCursor } = toPage(rows, limit);
    const names = await this.driverNames(items);
    return {
      items: items.map((route) => ({ ...route, driverName: nameFor(route, names) })),
      nextCursor,
    };
  }

  async get(id: string): Promise<RouteWithStops> {
    const route = await this.prisma.client.route.findUnique({
      where: { id },
      include: { ...routeFields, stops: inOrder },
    });
    if (!route) throw new NotFoundError('Route');
    const [names, legs] = await Promise.all([
      this.driverNames([route]),
      this.legs.refs(route.stops.map(({ legId }) => legId)),
    ]);
    return {
      ...route,
      driverName: nameFor(route, names),
      stops: route.stops.map((stop) => ({ ...stop, leg: legs.get(stop.legId)! })),
    };
  }

  /** Replaces the list of stops. This is how stops are added, removed and reordered. */
  async setStops(id: string, { version, stops }: SetRouteStopsInput): Promise<RouteWithStops> {
    await this.prisma.transaction(async (tx) => {
      await lockPlanning(tx);
      await this.lockDraft(tx, id, version);
      const legIds = stops.map(({ legId }) => legId);
      const legs = await this.legs.refs(legIds, tx);
      assertOurs(stops, legs);
      assertOnTheWay(legs);
      await assertOnNoOtherRoute(tx, id, legs);

      await tx.routeStop.deleteMany({ where: { routeId: id } });
      await tx.routeStop.createMany({
        data: stops.map((stop, index) => ({ ...stop, routeId: id, position: index + 1 })),
      });
      await tx.route.update({ where: { id }, data: { version: { increment: 1 } } });
    });
    return this.get(id);
  }

  /**
   * A driver can have several routes on one day, all in the same vehicle. When the last
   * route lets go of an assignment, it is deleted, and both are free again.
   */
  async assign(id: string, { version, assignment }: AssignRouteInput): Promise<RouteWithStops> {
    await this.prisma.transaction(async (tx) => {
      await lockPlanning(tx);
      const route = await this.lockDraft(tx, id, version);
      await tx.route.update({
        where: { id },
        data: { assignmentId: null, version: { increment: 1 } },
      });
      if (route.assignmentId) {
        await tx.driverAssignment.deleteMany({
          where: { id: route.assignmentId, routes: { none: {} } },
        });
      }
      if (assignment) {
        const { id: assignmentId } = await this.pair(tx, route.day, assignment);
        await tx.route.update({ where: { id }, data: { assignmentId } });
      }
    });
    return this.get(id);
  }

  /** From here on the route belongs to the driver. Shipments hear about it from the event. */
  async start(id: string, { version }: StartRouteInput): Promise<RouteWithStops> {
    await this.prisma.transaction(async (tx) => {
      const { day, warehouse, assignment, stops } = await this.lockDraft(tx, id, version);
      const startedAt = new Date();
      // The vehicle was taken for that day only.
      if (formatDay(day) !== dayIn(warehouse.timeZone, startedAt)) {
        throw new ConflictError(
          `This route is planned for ${formatDay(day)} and can only start on that day`,
          'wrong_day',
        );
      }
      if (!assignment) {
        throw new ConflictError('Choose a driver and a vehicle first', 'not_assigned');
      }
      if (stops.length === 0) throw new ConflictError('Add a stop first', 'no_stops');
      await this.drivers.requireActive(assignment.driverId, tx);
      const legIds = stops.map(({ legId }) => legId);
      assertOnTheWay(await this.legs.refs(legIds, tx));

      await tx.route.update({
        where: { id },
        data: { status: 'started', startedAt, version: { increment: 1 } },
      });
      await this.outbox.publish(tx, {
        type: 'route.started',
        aggregate: { type: 'route', id },
        occurredAt: startedAt,
        payload: {
          routeId: id,
          startedAt: startedAt.toISOString(),
          stops: stops.map((stop) => ({ stopId: stop.id, legId: stop.legId, kind: stop.kind })),
        },
      });
    });
    return this.get(id);
  }

  private async lockDraft(tx: Tx, id: string, version: number): Promise<DraftRoute> {
    await tx.$queryRaw`SELECT 1 FROM routes WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
    const route = await tx.route.findUnique({ where: { id }, include: draftFields });
    if (!route) throw new NotFoundError('Route');
    if (route.status !== 'draft') {
      throw new ConflictError(
        `This route has ${route.status} and can no longer be changed`,
        'route_not_draft',
        { status: route.status },
      );
    }
    if (route.version !== version) {
      throw new ConflictError(
        'Somebody else has changed this route. Look at it again before you change it',
        'route_changed',
        { version: route.version },
      );
    }
    return route;
  }

  /** The assignment of this driver and this vehicle on that day. The caller holds the lock. */
  private async pair(
    tx: Tx,
    day: Date,
    { driverId, vehicleId }: { driverId: string; vehicleId: string },
  ): Promise<DriverAssignment> {
    await this.drivers.requireActive(driverId, tx);
    const vehicle = await tx.vehicle.findUnique({ where: { id: vehicleId } });
    if (!vehicle) throw new InvalidInputError('This vehicle does not exist');

    const onThatDay = await tx.driverAssignment.findMany({
      where: { day, OR: [{ driverId }, { vehicleId }] },
      include: { vehicle: true },
    });
    const ofDriver = onThatDay.find((row) => row.driverId === driverId);
    if (ofDriver?.vehicleId === vehicleId) return ofDriver;
    if (ofDriver) {
      throw new ConflictError(
        `This driver has another route on that day, in ${ofDriver.vehicle.code}`,
        'driver_taken',
      );
    }
    if (onThatDay.length > 0) {
      throw new ConflictError(`${vehicle.code} has another driver on that day`, 'vehicle_taken');
    }
    return tx.driverAssignment.create({ data: { day, driverId, vehicleId } });
  }

  private async driverNames(routes: RouteRow[]): Promise<Map<string, { name: string }>> {
    const ids = routes.flatMap(({ assignment }) => (assignment ? [assignment.driver.userId] : []));
    return this.users.findNames(ids);
  }
}

function nameFor({ assignment }: RouteRow, names: Map<string, { name: string }>): string | null {
  return assignment ? names.get(assignment.driver.userId)!.name : null;
}

/** Points at the stop, because the list is what the dispatcher just sent. */
function assertOurs(stops: Pick<RouteStop, 'legId'>[], legs: Map<string, LegRef>): void {
  const problems = stops.flatMap(({ legId }, index) => {
    const leg = legs.get(legId);
    const path = `stops.${index}.legId`;
    if (!leg) return [{ path, message: 'This leg does not exist' }];
    if (leg.carrier.id === OWN_FLEET) return [];
    const { shipment, carrier } = leg;
    return [{ path, message: `${shipment.reference} goes with ${carrier.name}` }];
  });
  if (problems.length > 0) {
    throw new InvalidInputError('Only legs of our own fleet can be on a route', problems);
  }
}

/** A shipment can be cancelled or delivered in another way after it was put on a route. */
function assertOnTheWay(legs: Map<string, LegRef>): void {
  const finished = [...legs.values()].filter(({ status }) => isFinalStatus(status));
  if (finished.length > 0) {
    throw new ConflictError(
      `Take these off the route first: ${finished
        .map(({ shipment, status }) => `${shipment.reference} is ${status}`)
        .join(', ')}`,
      'leg_finished',
      { legIds: finished.map(({ id }) => id) },
    );
  }
}

async function assertOnNoOtherRoute(
  tx: Tx,
  routeId: string,
  legs: Map<string, LegRef>,
): Promise<void> {
  const taken = await tx.routeStop.findMany({
    // Only open stops count, so a leg is free for another try after a failed one, and after
    // somebody reopened its shipment. This does not keep a delivered leg off a route:
    // `assertOnTheWay` does, as soon as the leg has heard of the delivery.
    where: { legId: { in: [...legs.keys()] }, routeId: { not: routeId }, finishedAt: null },
    distinct: ['legId'],
    select: { legId: true, route: { select: { id: true, name: true, day: true } } },
  });
  if (taken.length > 0) {
    throw new ConflictError(
      `Already on another route: ${taken
        .map(({ legId, route }) => {
          const { reference } = legs.get(legId)!.shipment;
          return `${reference} is on "${route.name}" of ${formatDay(route.day)}`;
        })
        .join(', ')}`,
      'leg_taken',
      taken.map(({ legId, route }) => ({ legId, routeId: route.id })),
    );
  }
}
