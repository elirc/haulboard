import { z } from 'zod';

/**
 * What `/public/v1` takes and gives. Systems of our customers depend on it, and we cannot
 * update them. So nothing here comes from the types of the web app, not even a list that
 * is the same today. What may change here is in docs/public-api.md.
 */

export const SHIPMENT_STATUSES_V1 = [
  'created',
  'booked',
  'picked_up',
  'in_transit',
  'out_for_delivery',
  'delivered',
  'exception',
  'cancelled',
] as const;
export type ShipmentStatusV1 = (typeof SHIPMENT_STATUSES_V1)[number];

export type ServiceLevelV1 = 'economy' | 'standard' | 'express' | 'same_day';

const instant = z.iso.datetime({ offset: true });

/** Strict, because a filter with a typo would otherwise return everything. */
export const listShipmentsV1Schema = z
  .strictObject({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    cursor: z.string().max(200).optional(),
    status: z.enum(SHIPMENT_STATUSES_V1).optional(),
    /** Part of our reference or of the customer's own. Empty is no filter. */
    q: z
      .string()
      .trim()
      .max(100)
      .transform((text) => text || undefined)
      .optional(),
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
  status: ShipmentStatusV1;
  /** When the current status began. */
  statusSince: string;
  serviceLevel: ServiceLevelV1;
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
    status: ShipmentStatusV1;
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
  history: { status: ShipmentStatusV1; occurredAt: string; reason: string | null }[];
}
