import { z } from 'zod';
import type { CarrierEvent } from '../carrier-adapter';
import { meaningOf, type Vocabulary } from '../vocabulary';

export const KESTREL_VOCABULARY: Vocabulary = {
  services: { SAMEDAY: 'same_day', NEXTDAY: 'express' },
  events: {
    REG: [null, 'The parcel was registered'],
    COL: ['picked_up', 'Kestrel collected the parcel'],
    HUB: ['in_transit', 'The parcel is at a depot'],
    OFD: ['out_for_delivery', 'A courier took the parcel out'],
    DLV: ['delivered', 'The parcel was delivered'],
    NDL: ['exception', 'Nobody could receive the parcel'],
    DMG: ['exception', 'The parcel was damaged on the way'],
    RTS: ['exception', 'The parcel is going back to the sender'],
  },
};

/** One scan as Kestrel sends it, in a webhook or in the answer to `parcels.track`. */
export const kestrelScanSchema = z.object({
  parcelRef: z.string().min(1),
  code: z.string().min(1),
  /** Seconds since 1970. */
  ts: z.number().int().positive(),
  // The code matters more than the place, so a strange place does not cost us the scan.
  place: z.string().nullish().catch(null),
});
export type KestrelScan = z.infer<typeof kestrelScanSchema>;

export function toCarrierEvent({ parcelRef, code, ts, place }: KestrelScan): CarrierEvent {
  // "Des Moines IA". Without a region at the end, all of it is the city.
  const [, city, region] = /^(.+) ([A-Z]{2})$/.exec(place ?? '') ?? [];
  return {
    // Kestrel has no id for a scan. The contract says that these three identify it.
    key: `${parcelRef}/${code}/${ts}`,
    trackingNumber: parcelRef,
    code,
    ...meaningOf(KESTREL_VOCABULARY, code),
    city: city ?? (place || null),
    region: region ?? null,
    occurredAt: new Date(ts * 1000),
  };
}
