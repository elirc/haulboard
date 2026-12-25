import {
  canTransition,
  isFinalStatus,
  type ShipmentStatus,
  type StatusSource,
} from '@haulboard/contracts';

/** A carrier clock may be a little ahead of ours. Beyond this, the time is wrong. */
export const FUTURE_TOLERANCE_MS = 15 * 60 * 1000;

/** Which status wins when two reports carry the same time. */
const STEP: Record<ShipmentStatus, number> = {
  created: 0,
  booked: 1,
  picked_up: 2,
  in_transit: 3,
  out_for_delivery: 4,
  exception: 5,
  delivered: 6,
  cancelled: 7,
};

/** Who can report on a leg. People change the shipment instead. */
export type ReportSource = Exclude<StatusSource, 'user' | 'api'>;

export interface LegReport {
  status: ShipmentStatus;
  occurredAt: Date;
  source: ReportSource;
}

/**
 * - `change`: the leg takes the reported status.
 * - `confirm`: the leg already has it. Only its time moves forward, so that an older
 *   event cannot undo it later.
 * - `ignore`: late, too early, or not possible from here. It stays in the timeline.
 */
export type LegDecision = 'change' | 'confirm' | 'ignore';

export interface LegState {
  status: ShipmentStatus;
  statusOccurredAt: Date;
  /** When a dispatcher last reopened the shipment after a delivery. */
  reopenedAt?: Date | null;
}

/** The rules for late, repeated and skipped events. See docs/shipment-state-machine.md. */
export function decideLeg(leg: LegState, report: LegReport, now: Date): LegDecision {
  const time = report.occurredAt.getTime();
  const since = leg.statusOccurredAt.getTime();
  if (time > now.getTime() + FUTURE_TOLERANCE_MS) return 'ignore';
  if (report.status === leg.status) {
    return time > since && !isFinalStatus(leg.status) ? 'confirm' : 'ignore';
  }

  const isScan = report.source !== 'system';
  if (!canTransition(leg.status, report.status, { allowSkips: isScan })) return 'ignore';

  // The time of a booking comes from our clock. Nothing happens to a leg before it is
  // booked, but a carrier that rounds to the minute can make it look that way.
  if (leg.status === 'booked') return 'change';
  if (leg.status === 'exception' && report.status === 'delivered') {
    // The dispatcher knew about this delivery and reopened the shipment anyway.
    if (leg.reopenedAt && time <= leg.reopenedAt.getTime()) return 'ignore';
    // The goods have arrived, whatever we thought was wrong.
    if (isScan) return 'change';
  }

  if (time === since) return STEP[report.status] > STEP[leg.status] ? 'change' : 'ignore';
  return time > since ? 'change' : 'ignore';
}

const MOVING: readonly ShipmentStatus[] = [
  'picked_up',
  'in_transit',
  'out_for_delivery',
  'delivered',
];

/**
 * Whether a report shows that a carrier or driver has the goods. Carriers only report
 * problems with goods that they have. A driver can also mean that nobody was there to
 * hand them over, and the system that there is no label.
 */
export function showsPickup({ status, source }: Omit<LegReport, 'occurredAt'>): boolean {
  if (status === 'exception') return source.startsWith('carrier:');
  return MOVING.includes(status);
}

const NOT_STARTED: readonly ShipmentStatus[] = ['created', 'booked'];

/**
 * The leg that says how the shipment is doing: the last one that anything happened to,
 * or the first when nothing has happened yet. Takes the statuses in travel order.
 * Returns -1 when every leg is cancelled.
 */
export function currentLegIndex(statuses: readonly ShipmentStatus[]): number {
  const started = statuses.findLastIndex(
    (status) => status !== 'cancelled' && !NOT_STARTED.includes(status),
  );
  return started === -1 ? statuses.findIndex((status) => status !== 'cancelled') : started;
}

/**
 * The status of a booked shipment, from the statuses of its legs in travel order.
 * Once a later leg has the goods, a problem on an earlier leg is over. A leg that was
 * cancelled and replaced does not count.
 */
export function shipmentStatusFromLegs(statuses: readonly ShipmentStatus[]): ShipmentStatus {
  const active = statuses.filter((status) => status !== 'cancelled');
  const index = currentLegIndex(active);
  const current = active[index];
  if (!current) throw new Error('A shipment without active legs has no status to derive');

  if (current === 'exception' || NOT_STARTED.includes(current)) return current;
  // Picking up the first leg starts the journey. Picking up a later one continues it.
  if (current === 'picked_up') return index === 0 ? 'picked_up' : 'in_transit';
  // Reaching the end of an earlier leg is a hand-over, not a delivery.
  return index === active.length - 1 ? current : 'in_transit';
}

/** What decides where a leg goes on after a problem. */
export interface LegToResume {
  status: ShipmentStatus;
  startedAt: Date | null;
  carrierService: string | null;
  trackingNumber: string | null;
}

/**
 * The status of a leg once somebody has solved its problem. When the carrier or driver has
 * the goods, they move on. Otherwise the leg waits for its pickup again.
 */
export function statusAfterProblem({ status, startedAt }: LegToResume): ShipmentStatus {
  if (status !== 'exception') return status;
  return startedAt ? 'in_transit' : 'booked';
}

/**
 * What a shipment with an exception becomes when a person ends it, or null when that is not
 * possible yet: a leg that has no label waits for a pickup that cannot come. Our own fleet
 * has no service and needs no label.
 */
export function shipmentStatusAfterProblem(legs: readonly LegToResume[]): ShipmentStatus | null {
  const hasNoLabel = legs.some(
    (leg) =>
      leg.status === 'exception' && !leg.startedAt && leg.carrierService && !leg.trackingNumber,
  );
  return hasNoLabel ? null : shipmentStatusFromLegs(legs.map(statusAfterProblem));
}
