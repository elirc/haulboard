import {
  isOpenStop,
  type ArriveAtStopInput,
  type CompleteStopInput,
  type FailStopInput,
} from '@haulboard/contracts';
import type { Prisma, RouteStop } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import {
  ConflictError,
  DomainError,
  InvalidInputError,
  NotFoundError,
} from '../../platform/http/errors';
import { OutboxService } from '../../platform/outbox/outbox.service';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { LegDirectoryService, type LegRef } from '../shipments/leg-directory.service';
import { dayIn, formatDay, parseDay } from './days';
import { ProofsService, type ProofUploads, type StoredFiles } from './proofs.service';

const DAY_MS = 24 * 60 * 60 * 1000;

const forDriver = {
  warehouse: { select: { id: true, code: true, name: true, timeZone: true } },
  assignment: { select: { vehicle: { select: { id: true, code: true } } } },
  stops: {
    orderBy: { position: 'asc' },
    include: { proof: { select: { recipientName: true } } },
  },
} satisfies Prisma.RouteInclude;

type RouteRow = Prisma.RouteGetPayload<{ include: typeof forDriver }>;
export type DriverRouteRow = Omit<RouteRow, 'stops'> & {
  stops: (RouteRow['stops'][number] & { leg: LegRef })[];
};

/** What a step has to know: the stop itself, and the others of the route. */
interface CurrentStop {
  stop: RouteStop;
  others: RouteStop[];
  startedAt: Date;
}

/**
 * The work of a driver. Everything here is limited to routes of the caller.
 *
 * Phones lose their connection, so every step can arrive late or twice. A step that was
 * already done changes nothing and succeeds. Its time is the time of the first tap.
 */
@Injectable()
export class DriverRoutesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly legs: LegDirectoryService,
    private readonly proofs: ProofsService,
    private readonly outbox: OutboxService,
  ) {}

  /** The routes of today, and older ones that are not finished. */
  async today(auth: AuthContext): Promise<DriverRouteRow[]> {
    const now = new Date();
    const dayFromNow = (days: number) =>
      parseDay(formatDay(new Date(now.getTime() + days * DAY_MS)));
    const rows = await this.prisma.client.route.findMany({
      where: {
        ...ownedBy(auth),
        // Today is not the same day in every warehouse, so look around it first.
        OR: [{ status: 'started' }, { day: { gte: dayFromNow(-1), lte: dayFromNow(1) } }],
      },
      include: forDriver,
      orderBy: [{ day: 'asc' }, { name: 'asc' }],
    });
    const order = { started: 0, draft: 1, finished: 2 };
    return this.withLegs(
      rows
        .filter(
          ({ status, day, warehouse }) =>
            status === 'started' || formatDay(day) === dayIn(warehouse.timeZone, now),
        )
        .sort((a, b) => order[a.status] - order[b.status]),
    );
  }

  arrive(auth: AuthContext, stopId: string, input: ArriveAtStopInput): Promise<DriverRouteRow> {
    return this.step(auth, stopId, async (tx, current) => {
      if (current.stop.status !== 'planned') return;
      await tx.routeStop.update({
        where: { id: stopId },
        data: { status: 'arrived', arrivedAt: timeOf(input, current) },
      });
    });
  }

  /** The first report counts. When it is repeated, the files of the repeat are thrown away. */
  async complete(
    auth: AuthContext,
    stopId: string,
    input: CompleteStopInput,
    uploads: ProofUploads,
  ): Promise<DriverRouteRow> {
    const stop = await this.findStop(this.prisma.client, auth, stopId);
    const isDelivery = stop.kind === 'delivery';
    if (isDelivery) assertProof(input, uploads);
    // A stop that is closed stays closed, so there is no use for its files.
    const needsFiles = isDelivery && isOpenStop(stop.status);
    const files = needsFiles ? await this.proofs.store(uploads) : NO_FILES;

    let used = false;
    try {
      const route = await this.step(auth, stopId, async (tx, current) => {
        used = await this.finishAsCompleted(tx, current, input, files);
      });
      if (!used) await this.proofs.discard(files);
      return route;
    } catch (error) {
      // After any other error we do not know whether the proof was saved. A picture too
      // many is better than a proof without its picture.
      if (error instanceof DomainError) await this.proofs.discard(files);
      throw error;
    }
  }

  fail(auth: AuthContext, stopId: string, input: FailStopInput): Promise<DriverRouteRow> {
    return this.step(auth, stopId, async (tx, current) => {
      const { stop, others } = current;
      if (stop.status === 'failed') return;
      if (stop.status === 'completed') {
        throw new ConflictError('This stop is completed already', 'stop_completed');
      }
      const { reason } = input;
      const finishedAt = timeOf(input, current);
      await tx.routeStop.update({
        where: { id: stopId },
        data: { status: 'failed', finishedAt, failureReason: reason },
      });
      const delivery = others.find(
        ({ kind, legId, status }) =>
          kind === 'delivery' && legId === stop.legId && isOpenStop(status),
      );
      if (delivery) {
        // Without the goods there is nothing to deliver. One problem, so one event.
        await tx.routeStop.update({
          where: { id: delivery.id },
          data: { status: 'failed', finishedAt, failureReason: 'The goods were not picked up' },
        });
      }
      const rest = others.filter(({ id }) => id !== delivery?.id);
      await this.finishRoute(tx, stop.routeId, rest, finishedAt);
      await this.outbox.publish(tx, {
        type: 'stop.failed',
        aggregate: { type: 'stop', id: stopId },
        customerId: await this.customerOf(tx, stop),
        occurredAt: finishedAt,
        payload: {
          stopId,
          legId: stop.legId,
          kind: stop.kind,
          failedAt: finishedAt.toISOString(),
          reason,
        },
      });
    });
  }

  /** Returns false when the stop was completed before. */
  private async finishAsCompleted(
    tx: Tx,
    current: CurrentStop,
    input: CompleteStopInput,
    files: StoredFiles,
  ): Promise<boolean> {
    const { stop, others } = current;
    if (stop.status === 'completed') return false;
    if (stop.status === 'failed') {
      throw new ConflictError(
        `This stop is closed already: ${stop.failureReason}. Tell your dispatcher`,
        'stop_failed',
      );
    }
    const pickup = pickupOf(current);
    if (pickup && pickup.status !== 'completed') {
      throw new ConflictError(
        `Pick up these goods first, at stop ${pickup.position}`,
        'not_picked_up',
      );
    }
    if (stop.kind === 'pickup') {
      const leg = (await this.legs.refs([stop.legId], tx)).get(stop.legId)!;
      if (leg.status === 'cancelled') {
        throw new ConflictError(
          'This shipment was cancelled. Leave the goods where they are',
          'shipment_cancelled',
        );
      }
    }

    const finishedAt = timeOf(input, current);
    await tx.routeStop.update({
      where: { id: stop.id },
      data: { status: 'completed', finishedAt },
    });
    const proof =
      stop.kind === 'delivery'
        ? await tx.proofOfDelivery.create({
            data: { stopId: stop.id, recipientName: input.recipientName!, ...files },
          })
        : null;
    await this.finishRoute(tx, stop.routeId, others, finishedAt);
    await this.outbox.publish(tx, {
      type: 'stop.completed',
      aggregate: { type: 'stop', id: stop.id },
      customerId: await this.customerOf(tx, stop),
      occurredAt: finishedAt,
      payload: {
        stopId: stop.id,
        legId: stop.legId,
        kind: stop.kind,
        completedAt: finishedAt.toISOString(),
        podId: proof?.id ?? null,
      },
    });
    return true;
  }

  /** Locks the route, so that the steps of one route happen one after the other. */
  private async step(
    auth: AuthContext,
    stopId: string,
    work: (tx: Tx, current: CurrentStop) => Promise<void>,
  ): Promise<DriverRouteRow> {
    const routeId = await this.prisma.transaction(async (tx) => {
      const { routeId } = await this.findStop(tx, auth, stopId);
      await tx.$queryRaw`SELECT 1 FROM routes WHERE id = ${routeId}::uuid FOR NO KEY UPDATE`;
      const { startedAt, stops } = await tx.route.findUniqueOrThrow({
        where: { id: routeId },
        include: { stops: true },
      });
      // A dispatcher can still change a draft, and then this stop may be gone by now.
      const stop = stops.find(({ id }) => id === stopId);
      if (!stop) throw new NotFoundError('Stop');
      if (!startedAt) {
        throw new ConflictError(
          'This route has not started yet. Ask your dispatcher to start it',
          'route_not_started',
        );
      }
      await work(tx, { stop, startedAt, others: stops.filter(({ id }) => id !== stopId) });
      return routeId;
    });
    const route = await this.prisma.client.route.findUniqueOrThrow({
      where: { id: routeId },
      include: forDriver,
    });
    return (await this.withLegs([route]))[0]!;
  }

  private async findStop(db: Tx, auth: AuthContext, id: string): Promise<RouteStop> {
    const stop = await db.routeStop.findFirst({ where: { id, route: ownedBy(auth) } });
    if (!stop) throw new NotFoundError('Stop');
    return stop;
  }

  /** The last stop ends the route. */
  private async finishRoute(
    tx: Tx,
    routeId: string,
    others: RouteStop[],
    finishedAt: Date,
  ): Promise<void> {
    if (others.some(({ status }) => isOpenStop(status))) return;
    await tx.route.update({
      where: { id: routeId },
      data: { status: 'finished', finishedAt, version: { increment: 1 } },
    });
  }

  private async customerOf(tx: Tx, { legId }: RouteStop): Promise<string> {
    return (await this.legs.refs([legId], tx)).get(legId)!.customer.id;
  }

  private async withLegs(routes: RouteRow[]): Promise<DriverRouteRow[]> {
    const legs = await this.legs.refs(
      routes.flatMap(({ stops }) => stops.map(({ legId }) => legId)),
    );
    return routes.map((route) => ({
      ...route,
      stops: route.stops.map((stop) => ({ ...stop, leg: legs.get(stop.legId)! })),
    }));
  }
}

const NO_FILES: StoredFiles = { photoKey: null, signatureKey: null };

const ownedBy = (auth: AuthContext) =>
  ({ assignment: { driver: { userId: auth.actorId } } }) satisfies Prisma.RouteWhereInput;

/** Where the goods of a delivery come from. Nothing when they were loaded at the warehouse. */
const pickupOf = ({ stop, others }: CurrentStop): RouteStop | undefined =>
  others.find(({ kind, legId }) => kind === 'pickup' && legId === stop.legId);

/**
 * The time on the phone, but not after now, and never before the previous step. A phone with
 * a wrong clock must not stop the work.
 *
 * For a delivery, the pickup of the same goods is a previous step too. The shipment ignores
 * reports that are older than its status, so with an earlier time the delivery would be lost.
 */
function timeOf({ occurredAt }: { occurredAt?: string }, current: CurrentStop): Date {
  const { stop, startedAt } = current;
  const now = Date.now();
  const reported = occurredAt ? new Date(occurredAt).getTime() : now;
  const previous = [startedAt, stop.arrivedAt, pickupOf(current)?.finishedAt];
  const earliest = Math.max(...previous.map((time) => time?.getTime() ?? 0));
  return new Date(Math.max(earliest, Math.min(now, reported)));
}

function assertProof({ recipientName }: CompleteStopInput, uploads: ProofUploads): void {
  const problems = [];
  if (!recipientName) problems.push({ path: 'recipientName', message: 'Say who took the goods' });
  if (!uploads.photo && !uploads.signature) {
    problems.push({ path: 'photo', message: 'Add a photo or a signature' });
  }
  if (problems.length > 0) {
    throw new InvalidInputError('A delivery needs a name, and a photo or a signature', problems);
  }
}
