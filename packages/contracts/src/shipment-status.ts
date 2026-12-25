export const SHIPMENT_STATUSES = [
  'created',
  'booked',
  'picked_up',
  'in_transit',
  'out_for_delivery',
  'delivered',
  'exception',
  'cancelled',
] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

/** Who said so. Carriers are named: `carrier:pronghorn`. */
export type StatusSource = `carrier:${string}` | 'driver' | 'user' | 'api' | 'system';

/**
 * What a report or a decision can do. One step is not in it: when a dispatcher solves a
 * problem, the legs say where the shipment goes on, and before the pickup that is `booked`.
 */
const TRANSITIONS: Record<ShipmentStatus, readonly ShipmentStatus[]> = {
  created: ['booked', 'cancelled'],
  booked: ['picked_up', 'cancelled', 'exception'],
  picked_up: ['in_transit', 'exception'],
  in_transit: ['out_for_delivery', 'exception'],
  out_for_delivery: ['delivered', 'in_transit', 'exception'],
  exception: ['picked_up', 'in_transit', 'out_for_delivery', 'delivered', 'cancelled'],
  delivered: [],
  cancelled: [],
};

/** The normal path, used to decide whether a carrier skipped ahead. */
const JOURNEY: readonly ShipmentStatus[] = [
  'booked',
  'picked_up',
  'in_transit',
  'out_for_delivery',
  'delivered',
];

export function isFinalStatus(status: ShipmentStatus): boolean {
  return TRANSITIONS[status].length === 0;
}

export function nextStatuses(from: ShipmentStatus): readonly ShipmentStatus[] {
  return TRANSITIONS[from];
}

export interface TransitionOptions {
  /** Carrier events, started routes and completed stops may jump forward. */
  allowSkips?: boolean;
  /** Dispatchers may reopen a delivered shipment by raising an exception. */
  allowReopen?: boolean;
}

export function canTransition(
  from: ShipmentStatus,
  to: ShipmentStatus,
  options: TransitionOptions = {},
): boolean {
  if (TRANSITIONS[from].includes(to)) return true;
  if (options.allowReopen && from === 'delivered' && to === 'exception') return true;
  if (!options.allowSkips) return false;
  const fromStep = JOURNEY.indexOf(from);
  const toStep = JOURNEY.indexOf(to);
  return fromStep !== -1 && toStep > fromStep;
}
