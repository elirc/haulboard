import type { DriverView, RouteDetail, RouteSummary, VehicleView } from '@haulboard/contracts';
import type { Prisma, RouteStop, Vehicle } from '@haulboard/db';
import type { LegRef } from '../shipments/leg-directory.service';
import { formatDay } from './days';
import type { DriverWithUser } from './drivers.service';

export const routeFields = {
  warehouse: { select: { id: true, code: true, name: true } },
  assignment: { include: { driver: true, vehicle: true } },
  _count: { select: { stops: true } },
} satisfies Prisma.RouteInclude;

export type RouteRow = Prisma.RouteGetPayload<{ include: typeof routeFields }>;
/** The name of the driver is in `users`. Null without a driver. */
export type RouteWithDriver = RouteRow & { driverName: string | null };
export type RouteWithStops = RouteWithDriver & { stops: (RouteStop & { leg: LegRef })[] };

export function toVehicle({ id, code, licensePlate, createdAt }: Vehicle): VehicleView {
  return { id, code, licensePlate, createdAt: createdAt.toISOString() };
}

export function toDriver(row: DriverWithUser): DriverView {
  const { id, userId, name, phone, active, createdAt } = row;
  return { id, userId, name, phone, active, createdAt: createdAt.toISOString() };
}

export function toRouteSummary(row: RouteWithDriver): RouteSummary {
  const { assignment, driverName } = row;
  return {
    id: row.id,
    name: row.name,
    day: formatDay(row.day),
    warehouse: row.warehouse,
    status: row.status,
    version: row.version,
    driver: assignment && { id: assignment.driver.id, name: driverName! },
    vehicle: assignment && { id: assignment.vehicle.id, code: assignment.vehicle.code },
    stopCount: row._count.stops,
    startedAt: row.startedAt?.toISOString() ?? null,
    finishedAt: row.finishedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toRouteDetail(row: RouteWithStops): RouteDetail {
  return {
    ...toRouteSummary(row),
    stops: row.stops.map(({ id, position, kind, status, leg, ...stop }) => ({
      id,
      position,
      kind,
      status,
      arrivedAt: stop.arrivedAt?.toISOString() ?? null,
      finishedAt: stop.finishedAt?.toISOString() ?? null,
      failureReason: stop.failureReason,
      leg: { id: leg.id, status: leg.status },
      shipment: leg.shipment,
      customer: leg.customer,
      address: kind === 'pickup' ? leg.origin : leg.destination,
    })),
  };
}
