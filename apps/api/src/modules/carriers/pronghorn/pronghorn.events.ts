import type { ShipmentStatus } from '@haulboard/contracts';
import { z } from 'zod';
import type { CarrierEvent } from '../carrier-adapter';

/** One event as Pronghorn sends it, in a webhook or in the list of events. */
export const pronghornEventSchema = z.object({
  eventId: z.string().min(1),
  trackingNumber: z.string().min(1),
  // Not an enum: a status that Pronghorn adds later must not break the others.
  status: z.string().min(1),
  occurredAt: z.iso.datetime({ offset: true }),
  // The status matters more than the place, so a strange place does not cost us the event.
  location: z.object({ city: z.string(), region: z.string() }).nullish().catch(null),
});
export type PronghornEvent = z.infer<typeof pronghornEventSchema>;

interface Meaning {
  status: ShipmentStatus | null;
  description: string;
}

const MEANINGS: ReadonlyMap<string, Meaning> = new Map<string, Meaning>([
  ['LABEL_CREATED', { status: null, description: 'The label was created' }],
  ['COLLECTED', { status: 'picked_up', description: 'Pronghorn collected the parcel' }],
  ['IN_TRANSIT', { status: 'in_transit', description: 'The parcel left a depot' }],
  ['OUT_FOR_DELIVERY', { status: 'out_for_delivery', description: 'A driver took the parcel out' }],
  ['DELIVERED', { status: 'delivered', description: 'The parcel was delivered' }],
  ['ATTEMPT_FAILED', { status: 'exception', description: 'Nobody could receive the parcel' }],
  ['DAMAGED', { status: 'exception', description: 'The parcel was damaged on the way' }],
  ['LOST', { status: 'exception', description: 'Pronghorn lost the parcel' }],
]);

export function toCarrierEvent(event: PronghornEvent): CarrierEvent {
  const meaning = MEANINGS.get(event.status);
  return {
    key: event.eventId,
    trackingNumber: event.trackingNumber,
    code: event.status,
    status: meaning?.status ?? null,
    description: meaning?.description ?? null,
    city: event.location?.city ?? null,
    region: event.location?.region ?? null,
    occurredAt: new Date(event.occurredAt),
  };
}
