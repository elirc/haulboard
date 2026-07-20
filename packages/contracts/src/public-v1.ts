import { z } from 'zod';
import { pageQuerySchema, searchSchema } from './common';
import { SHIPMENT_STATUSES, type ShipmentStatus } from './shipment-status';
import type { ServiceLevel } from './shipments';

/**
 * What `/public/v1` takes and gives. Systems of our customers depend on it, and we cannot
 * update them. So these types stand on their own, and do not follow the types of the web
 * app. What may change here is in docs/public-api.md.
 */

const instant = z.iso.datetime({ offset: true });

/** Strict, because a filter with a typo would otherwise return everything. */
export const listShipmentsV1Schema = z
  .strictObject({
    ...pageQuerySchema.shape,
    status: z.enum(SHIPMENT_STATUSES).optional(),
    /** Part of our reference or of the customer's own. */
    q: searchSchema,
    /** Included. */
    createdFrom: instant.optional(),
    /** Not included. */
    createdTo: instant.optional(),
  })
  .refine(
    ({ createdFrom, createdTo }) =>
      !createdFrom || !createdTo || new Date(createdFrom) < new Date(createdTo),
    { path: ['createdTo'], message: 'Must be later than createdFrom' },
  );
export type ListShipmentsV1Query = z.output<typeof listShipmentsV1Schema>;

export interface AddressV1 {
  name: string;
  line1: string;
  line2: string | null;
  city: string;
  region: string;
  postalCode: string;
  country: string;
  phone: string | null;
}

/** One shipment in the list. Times are ISO 8601 in UTC. */
export interface ShipmentV1 {
  id: string;
  reference: string;
  customerRef: string | null;
  status: ShipmentStatus;
  /** When the current status began. */
  statusSince: string;
  serviceLevel: ServiceLevel;
  origin: AddressV1;
  destination: AddressV1;
  promisedAt: string | null;
  estimatedAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
}

export interface ShipmentDetailV1 extends ShipmentV1 {
  bookedAt: string | null;
  /** Null until the shipment is booked. */
  price: { amountCents: number; currency: string } | null;
  /** In travel order. Empty until the shipment is booked. */
  legs: {
    carrier: { id: string; name: string };
    service: string | null;
    trackingNumber: string | null;
    status: ShipmentStatus;
  }[];
  parcels: {
    id: string;
    weightGrams: number;
    lengthMm: number;
    widthMm: number;
    heightMm: number;
    description: string | null;
  }[];
  /** In the order we heard about it. */
  history: { status: ShipmentStatus; occurredAt: string; reason: string | null }[];
}
