import {
  canCancel,
  canTransition,
  isFinalStatus,
  type Address,
  type ExceptionResolution,
  type ShipmentStatus,
  type StatusSource,
} from '@haulboard/contracts';
import type { Prisma, Shipment, ShipmentLeg } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { AuditService } from '../../platform/audit/audit.service';
import { seesAllAccounts, type Caller, type SystemContext } from '../../platform/auth/auth-context';
import { scopeToTenant } from '../../platform/auth/tenant';
import { ConflictError, NotFoundError } from '../../platform/http/errors';
import { OutboxService } from '../../platform/outbox/outbox.service';
import type { Tx } from '../../platform/prisma/prisma.service';
import { EstimatesService } from './estimates/estimates.service';
import {
  currentLegIndex,
  decideLeg,
  shipmentStatusAfterProblem,
  shipmentStatusFromLegs,
  showsPickup,
  statusAfterProblem,
  type LegDecision,
  type LegReport,
} from './leg-rules';
import { placeOf } from './shipment-views';

const withLegs = { legs: { orderBy: { sequence: 'asc' } } } satisfies Prisma.ShipmentInclude;
type LockedShipment = Prisma.ShipmentGetPayload<{ include: typeof withLegs }>;

/** A decision about the whole shipment, taken by a person or by our own code. */
export type ShipmentTransition = { shipmentId: string } & (
  | { to: 'booked' }
  | { to: 'cancelled'; reason?: string | null }
  | { to: 'exception'; reason: string }
);

/** A leg that takes the place of others. */
export interface NewLeg {
  carrierId: string;
  /** Null for our own fleet. */
  carrierService: string | null;
  origin: Address;
  destination: Address;
}

type ReportOnLeg = LegReport & { legId: string; reason?: string | null };

interface Change {
  to: ShipmentStatus;
  occurredAt: Date;
  source: StatusSource;
  actorId?: string | null;
  reason?: string | null;
  legId?: string | null;
  cancelledBy?: 'customer' | 'staff' | 'system';
}

/**
 * The only code that writes `status` on shipments and legs.
 *
 * - `transition()` is for decisions: book, cancel, raise an exception. It throws when
 *   the decision is not possible.
 * - `recordLegStatus()` is for reports: carrier events, stops, labels. Late, repeated
 *   and impossible reports are normal, so it ignores them and says so.
 * - `setLegStatus()` is for a carrier that we ask, and that answers in batches. It takes the
 *   status as the caller gives it.
 * - `resume()` ends an exception because a person solved the problem. The legs say where the
 *   shipment goes on.
 * - `replaceLegs()` changes who moves the shipment, and leaves its status alone.
 * - `assertCanLeave()` changes nothing. It is the check before goods leave a warehouse.
 *
 * All of them take the caller's transaction and lock the shipment until it ends, so
 * changes to one shipment happen one after the other. Keep that transaction short, and do
 * not call a carrier inside it. The history row and the domain events are part of it, and so
 * is the row in `shipment_exceptions` that dispatchers work with.
 *
 * Decisions also go to the audit log, with the person who made them. Reports do not:
 * the history already says where each one came from.
 *
 * To change several shipments, use one transaction for each. If they have to change
 * together, go through them in the order of their ids. In any other order, two
 * transactions with the same shipments can wait for each other.
 */
@Injectable()
export class ShipmentStatusService {
  constructor(
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    private readonly estimates: EstimatesService,
  ) {}

  /** Starts the history of a shipment that was just inserted. */
  async start(tx: Tx, caller: Caller, shipment: Shipment): Promise<void> {
    await tx.shipmentStatusHistory.create({
      data: {
        shipmentId: shipment.id,
        toStatus: shipment.status,
        source: sourceOf(caller),
        actorId: personId(caller),
        occurredAt: shipment.statusOccurredAt,
      },
    });
    await this.outbox.publish(tx, {
      type: 'shipment.created',
      aggregate: { type: 'shipment', id: shipment.id },
      customerId: shipment.customerId,
      occurredAt: shipment.statusOccurredAt,
      payload: {
        reference: shipment.reference,
        origin: placeOf(shipment.origin),
        destination: placeOf(shipment.destination),
      },
    });
    await this.recordDecision(tx, caller, shipment, 'shipment.created');
  }

  /**
   * Throws NotFoundError when the caller may not see the shipment, and ConflictError
   * (`invalid_transition`) when it cannot take this status now. Book after the legs exist.
   */
  async transition(tx: Tx, caller: Caller, request: ShipmentTransition): Promise<void> {
    const shipment = await this.lock(tx, caller, request.shipmentId);
    const { to } = request;
    const reopens = shipment.status === 'delivered' && to === 'exception';
    if (!isAllowed(caller, shipment.status, to)) {
      throw new ConflictError(
        `A shipment that is ${words(shipment.status)} cannot become ${words(to)}`,
        'invalid_transition',
        { from: shipment.status, to },
      );
    }

    const now = new Date();
    const legs = this.legsToMove(shipment, to);
    await tx.shipmentLeg.updateMany({
      where: { id: { in: legs.map((leg) => leg.id) } },
      data: { status: to, statusOccurredAt: now },
    });

    const reason = request.to === 'booked' ? null : (request.reason ?? null);
    await this.apply(tx, shipment, {
      to,
      occurredAt: now,
      source: sourceOf(caller),
      actorId: personId(caller),
      reason,
      legId: to === 'exception' ? legs[0]?.id : null,
      cancelledBy: cancelledBy(caller),
    });
    const action = reopens ? 'shipment.reopened' : `shipment.${to}`;
    await this.recordDecision(tx, caller, shipment, action, { from: shipment.status, reason });
  }

  /**
   * Lets a shipment go on after a person solved its problem. It takes the exception that they
   * looked at, because a scan can have ended that one, and there can be a new one since.
   * Throws ConflictError when it is not open any more (`exception_resolved`), and when the
   * leg has no label to go on with (`label_missing`). Then it needs other legs first.
   */
  async resume(
    tx: Tx,
    caller: Caller,
    { shipmentId, exceptionId }: { shipmentId: string; exceptionId: string },
  ): Promise<void> {
    const shipment = await this.lock(tx, caller, shipmentId);
    const open = await tx.shipmentException.findFirst({
      where: { id: exceptionId, shipmentId, resolvedAt: null },
      select: { id: true },
    });
    if (!open) {
      throw new ConflictError('This problem is already solved', 'exception_resolved', {
        status: shipment.status,
      });
    }
    const to = shipmentStatusAfterProblem(shipment.legs);
    if (!to) {
      throw new ConflictError(
        'This leg has no label, so nobody can pick it up. Give the shipment other legs first',
        'label_missing',
      );
    }

    const now = new Date();
    for (const leg of shipment.legs) {
      const status = statusAfterProblem(leg);
      if (status === leg.status) continue;
      await tx.shipmentLeg.update({
        where: { id: leg.id },
        data: { status, statusOccurredAt: now },
      });
    }
    await this.apply(tx, shipment, {
      to,
      occurredAt: now,
      source: sourceOf(caller),
      actorId: personId(caller),
    });
    await this.recordDecision(tx, caller, shipment, 'shipment.resumed', { to });
  }

  /**
   * Puts new legs, in travel order, in the place of the current ones. Possible from the
   * booking until the first pickup, otherwise ConflictError (`legs_fixed`). An exception
   * stays until somebody ends it, or until that pickup.
   *
   * The old legs are cancelled and kept. Their carriers know them by their sequence, so
   * the new ones count on from there.
   */
  async replaceLegs(tx: Tx, caller: Caller, shipmentId: string, plan: NewLeg[]): Promise<void> {
    const shipment = await this.lock(tx, caller, shipmentId);
    // An exception can come before the pickup, such as a failed label, or after it.
    const isBooked = shipment.status === 'booked' || shipment.status === 'exception';
    const hasStarted = shipment.legs.some((leg) => leg.startedAt && !leg.replacedAt);
    if (!isBooked || hasStarted) {
      throw new ConflictError(
        'The legs can only change between the booking and the first pickup',
        'legs_fixed',
        { status: shipment.status },
      );
    }

    const now = new Date();
    await tx.shipmentLeg.updateMany({
      where: { shipmentId, replacedAt: null },
      data: { status: 'cancelled', statusOccurredAt: now, replacedAt: now },
    });
    const last = Math.max(0, ...shipment.legs.map(({ sequence }) => sequence));
    const legs = await tx.shipmentLeg.createManyAndReturn({
      data: plan.map((leg, index) => ({
        ...leg,
        shipmentId,
        sequence: last + index + 1,
        status: 'booked' as const,
        statusOccurredAt: now,
      })),
      select: { id: true },
    });
    await this.outbox.publish(tx, {
      type: 'shipment.legs_changed',
      aggregate: { type: 'shipment', id: shipmentId },
      customerId: shipment.customerId,
      occurredAt: now,
      payload: { reference: shipment.reference, legIds: legs.map(({ id }) => id) },
    });
    const carriers = plan.map(({ carrierId }) => carrierId);
    await this.recordDecision(tx, caller, shipment, 'shipment.legs_replaced', { carriers });
  }

  /**
   * For the warehouse, right before goods go out of the door. Nobody can cancel the
   * shipment until the transaction ends. Throws ConflictError when the goods have to stay:
   *
   * - `cannot_leave`: it is not booked, was cancelled, or a leg has a problem. That can be
   *   a later leg: once the goods are gone, nobody can replace it any more.
   * - `label_not_ready`: we have asked for the label of the first leg and wait for it.
   *
   * This asks the legs, because the status can be `exception` for too long. After a failed
   * label, a dispatcher replaces the legs, and that alone does not change the status.
   */
  async assertCanLeave(tx: Tx, caller: Caller, shipmentId: string): Promise<void> {
    const { status, legs } = await this.lock(tx, caller, shipmentId);
    const active = legs.filter((leg) => leg.status !== 'cancelled');
    const [first] = active;
    if (status === 'created' || status === 'cancelled' || !first) {
      throw new ConflictError(
        `Goods cannot leave for a shipment that is ${words(status)}`,
        'cannot_leave',
        { status },
      );
    }
    // They have left, and somebody only says so now. There is nothing to stop any more.
    if (active.some((leg) => leg.startedAt)) return;
    if (active.some((leg) => leg.status === 'exception')) {
      throw new ConflictError(
        'A dispatcher has to solve the problem with this shipment first',
        'cannot_leave',
        { status },
      );
    }
    // Our own fleet has no service and needs no label.
    if (first.carrierService && !first.trackingNumber) {
      throw new ConflictError(
        'The label is not ready yet. Try again in a few minutes',
        'label_not_ready',
        { status },
      );
    }
  }

  /**
   * Applies one report to a leg, and lets the shipment follow its legs. The rules for
   * time and skipped steps are in `leg-rules.ts`. Safe to call twice with one report.
   */
  async recordLegStatus(
    tx: Tx,
    caller: SystemContext,
    report: ReportOnLeg,
  ): Promise<{ decision: LegDecision; shipmentStatus: ShipmentStatus }> {
    const { shipment, leg } = await this.lockWithLeg(tx, caller, report.legId);
    if (shipment.status === 'cancelled') {
      return { decision: 'ignore', shipmentStatus: shipment.status };
    }

    const mayUndoReopen = leg.status === 'exception' && report.status === 'delivered';
    const reopenedAt = mayUndoReopen ? await this.lastReopened(tx, shipment.id) : null;
    const decision = decideLeg({ ...leg, reopenedAt }, report, new Date());
    if (decision === 'ignore') {
      // Too late for the status, and maybe still the first sign that the goods have left.
      const startedAt = startOf(leg, report);
      if (startedAt !== leg.startedAt) {
        await tx.shipmentLeg.update({ where: { id: leg.id }, data: { startedAt } });
      }
      return { decision, shipmentStatus: shipment.status };
    }
    return { decision, shipmentStatus: await this.moveLeg(tx, shipment, leg, report) };
  }

  /**
   * Gives a leg this status, and lets the shipment follow its legs. The caller has put the
   * events of the carrier together already. A leg that was cancelled or replaced stays as it is.
   */
  async setLegStatus(tx: Tx, caller: SystemContext, report: ReportOnLeg): Promise<void> {
    const { shipment, leg } = await this.lockWithLeg(tx, caller, report.legId);
    if (shipment.status === 'cancelled' || leg.status === 'cancelled') return;
    await this.moveLeg(tx, shipment, leg, report);
  }

  /** Writes the new status of a leg. The caller holds the lock. Returns the shipment's status. */
  private async moveLeg(
    tx: Tx,
    shipment: LockedShipment,
    leg: ShipmentLeg,
    report: ReportOnLeg,
  ): Promise<ShipmentStatus> {
    const { status, occurredAt, source, reason } = report;
    await tx.shipmentLeg.update({
      where: { id: leg.id },
      data: { status, statusOccurredAt: occurredAt, startedAt: startOf(leg, report) },
    });
    const to = shipmentStatusFromLegs(
      shipment.legs.map((other) => (other.id === leg.id ? status : other.status)),
    );
    if (to !== shipment.status) {
      await this.apply(tx, shipment, { to, occurredAt, source, reason, legId: leg.id });
    } else if (status === 'exception') {
      await this.updateException(tx, shipment.id, { ...report, legId: leg.id });
    }
    return to;
  }

  private async lockWithLeg(
    tx: Tx,
    caller: Caller,
    legId: string,
  ): Promise<{ shipment: LockedShipment; leg: ShipmentLeg }> {
    const found = await tx.shipmentLeg.findUnique({
      where: { id: legId },
      select: { shipmentId: true },
    });
    if (!found) throw new NotFoundError('Shipment leg');
    const shipment = await this.lock(tx, caller, found.shipmentId);
    const leg = shipment.legs.find(({ id }) => id === legId);
    if (!leg) throw new NotFoundError('Shipment leg');
    return { shipment, leg };
  }

  /**
   * NO KEY leaves room for rows that point at the shipment, such as tracking events.
   * With a plain FOR UPDATE, two transactions that each insert one and then come here
   * would wait for each other.
   */
  private async lock(tx: Tx, caller: Caller, id: string): Promise<LockedShipment> {
    await tx.$queryRaw`SELECT 1 FROM shipments WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
    const shipment = await tx.shipment.findFirst({
      where: scopeToTenant(caller, { id }),
      include: withLegs,
    });
    if (!shipment) throw new NotFoundError('Shipment');
    return shipment;
  }

  /** Only a reopened shipment ever leaves `delivered`. */
  private async lastReopened(tx: Tx, shipmentId: string): Promise<Date | null> {
    const row = await tx.shipmentStatusHistory.findFirst({
      where: { shipmentId, fromStatus: 'delivered' },
      orderBy: { id: 'desc' },
      select: { occurredAt: true },
    });
    return row?.occurredAt ?? null;
  }

  /** Keeps the legs in step, so that the next report starts from the right place. */
  private legsToMove({ reference, legs }: LockedShipment, to: ShipmentTransition['to']) {
    if (to === 'cancelled') return legs.filter(({ status }) => !isFinalStatus(status));
    if (to === 'booked') {
      if (legs.length === 0) throw new Error(`${reference} has no legs to book`);
      return legs;
    }
    const index = currentLegIndex(legs.map(({ status }) => status));
    const current = legs[index];
    // Between two legs, the problem is with the one that should go next.
    const next =
      current?.status === 'delivered'
        ? legs.slice(index + 1).find(({ status }) => !isFinalStatus(status))
        : undefined;
    const leg = next ?? current;
    return leg ? [leg] : [];
  }

  /** Writes the new status, its history row and its events. The caller holds the lock. */
  private async apply(tx: Tx, shipment: LockedShipment, change: Change): Promise<void> {
    const { to, occurredAt, source } = change;
    await tx.shipment.update({
      where: { id: shipment.id },
      data: {
        status: to,
        statusOccurredAt: occurredAt,
        bookedAt: isBooking(shipment, to) ? occurredAt : undefined,
        // Reopening a delivered shipment clears it again.
        deliveredAt: to === 'delivered' ? occurredAt : null,
        // Always written, so that the old date does not stay when there is no new one.
        estimatedAt: await this.estimates.estimate(tx, shipment, to, occurredAt),
      },
    });
    await tx.shipmentStatusHistory.create({
      data: {
        shipmentId: shipment.id,
        fromStatus: shipment.status,
        toStatus: to,
        source,
        reason: change.reason,
        actorId: change.actorId,
        occurredAt,
      },
    });
    await this.trackException(tx, shipment, change);
    await this.publish(tx, shipment, change);
  }

  /**
   * For dispatchers, each time that a shipment has the status `exception` is a row of its own.
   * They see at once who has it, how long it waits, and how it ended.
   */
  private async trackException(tx: Tx, shipment: LockedShipment, change: Change): Promise<void> {
    const { to, occurredAt, source, reason, legId, actorId } = change;
    const { id: shipmentId, customerId } = shipment;
    if (to === 'exception') {
      await tx.shipmentException.create({
        data: { shipmentId, customerId, legId, reason, source, occurredAt },
      });
    } else if (shipment.status === 'exception') {
      await tx.shipmentException.updateMany({
        where: { shipmentId, resolvedAt: null },
        data: {
          resolvedAt: new Date(),
          resolvedById: actorId,
          resolution: resolutionOf(change),
        },
      });
    }
  }

  /**
   * Another report while the problem is open, such as "going back to the sender" after "nobody
   * was at home". The status stays, and the dispatcher needs the latest one.
   */
  private async updateException(
    tx: Tx,
    shipmentId: string,
    { legId, reason, source, occurredAt }: Omit<Change, 'to'>,
  ): Promise<void> {
    await tx.shipmentException.updateMany({
      where: { shipmentId, resolvedAt: null },
      data: { legId, reason, source, occurredAt },
    });
  }

  private recordDecision(
    tx: Tx,
    caller: Caller,
    { id, customerId, reference }: Shipment,
    action: string,
    details: Record<string, unknown> = {},
  ): Promise<void> {
    const entity = { type: 'shipment', id };
    const entry = { action, entity, customerId, details: { reference, ...details } };
    return this.audit.record(caller, entry, tx);
  }

  /** Every change has `status_changed`. Four of them also have an event of their own. */
  private async publish(tx: Tx, shipment: LockedShipment, change: Change): Promise<void> {
    const { to, occurredAt, source } = change;
    const { reference } = shipment;
    const legIds = shipment.legs.filter(({ status }) => status !== 'cancelled').map(({ id }) => id);
    const common = {
      aggregate: { type: 'shipment', id: shipment.id },
      customerId: shipment.customerId,
      occurredAt,
    };
    await this.outbox.publish(tx, {
      ...common,
      type: 'shipment.status_changed',
      payload: {
        reference,
        from: shipment.status,
        to,
        occurredAt: occurredAt.toISOString(),
        source,
      },
    });

    if (isBooking(shipment, to)) {
      await this.outbox.publish(tx, {
        ...common,
        type: 'shipment.booked',
        payload: { reference, legIds, serviceLevel: shipment.serviceLevel },
      });
    } else if (to === 'delivered') {
      await this.outbox.publish(tx, {
        ...common,
        type: 'shipment.delivered',
        payload: {
          reference,
          legIds,
          deliveredAt: occurredAt.toISOString(),
          promisedDate: shipment.promisedAt?.toISOString() ?? null,
          deliveredBefore: (await this.lastReopened(tx, shipment.id)) !== null,
        },
      });
    } else if (to === 'exception') {
      await this.outbox.publish(tx, {
        ...common,
        type: 'shipment.exception',
        payload: {
          reference,
          reason: change.reason ?? 'No reason given',
          legId: change.legId ?? null,
        },
      });
    } else if (to === 'cancelled') {
      await this.outbox.publish(tx, {
        ...common,
        type: 'shipment.cancelled',
        payload: {
          reference,
          reason: change.reason ?? null,
          cancelledBy: change.cancelledBy ?? 'system',
        },
      });
    }
  }
}

function isAllowed(caller: Caller, from: ShipmentStatus, to: ShipmentStatus): boolean {
  if (caller.kind === 'system') return canTransition(from, to);
  if (to === 'cancelled') return canCancel(from, caller.role);
  const allowReopen = caller.role === 'dispatcher' || caller.role === 'admin';
  return canTransition(from, to, { allowReopen });
}

/** When somebody first had the goods of this leg, as far as we know after this report. */
function startOf(leg: ShipmentLeg, report: LegReport): Date | null {
  return leg.startedAt ?? (showsPickup(report) ? report.occurredAt : null);
}

/** A shipment also becomes `booked` when a problem before the pickup is solved. */
const isBooking = ({ status: from }: Shipment, to: ShipmentStatus): boolean =>
  from === 'created' && to === 'booked';

function resolutionOf({ to, source }: Change): ExceptionResolution {
  if (to === 'cancelled') return 'cancelled';
  return source === 'user' ? 'resumed' : 'moved_on';
}

function sourceOf(caller: Caller): StatusSource {
  if (caller.kind === 'system') return 'system';
  return caller.kind === 'api_key' ? 'api' : 'user';
}

/** `actor_id` holds a user or an API key. The system has a name, not an id. */
function personId(caller: Caller): string | null {
  return caller.kind === 'system' ? null : caller.actorId;
}

function cancelledBy(caller: Caller): Change['cancelledBy'] {
  if (caller.kind === 'system') return 'system';
  return seesAllAccounts(caller) ? 'staff' : 'customer';
}

const words = (status: ShipmentStatus): string => status.replaceAll('_', ' ');
