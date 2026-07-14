import { z } from 'zod';
import type { CarrierEvent } from '../carrier-adapter';
import { meaningOf, type Vocabulary } from '../vocabulary';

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

export const PRONGHORN_VOCABULARY: Vocabulary = {
  services: { GROUND: 'standard', EXPRESS: 'express' },
  events: {
    LABEL_CREATED: [null, 'The label was created'],
    COLLECTED: ['picked_up', 'Pronghorn collected the parcel'],
    IN_TRANSIT: ['in_transit', 'The parcel left a depot'],
    OUT_FOR_DELIVERY: ['out_for_delivery', 'A driver took the parcel out'],
    DELIVERED: ['delivered', 'The parcel was delivered'],
    ATTEMPT_FAILED: ['exception', 'Nobody could receive the parcel'],
    DAMAGED: ['exception', 'The parcel was damaged on the way'],
    LOST: ['exception', 'Pronghorn lost the parcel'],
  },
};

export function toCarrierEvent(event: PronghornEvent): CarrierEvent {
  return {
    key: event.eventId,
    trackingNumber: event.trackingNumber,
    code: event.status,
    ...meaningOf(PRONGHORN_VOCABULARY, event.status),
    city: event.location?.city ?? null,
    region: event.location?.region ?? null,
    occurredAt: new Date(event.occurredAt),
  };
}
