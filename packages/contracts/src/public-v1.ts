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

export const SERVICE_LEVELS_V1 = ['economy', 'standard', 'express', 'same_day'] as const;
export type ServiceLevelV1 = (typeof SERVICE_LEVELS_V1)[number];

const instant = z.iso.datetime({ offset: true });

/** Half of an emoji or a NUL character. JSON can hold both, and PostgreSQL cannot. */
const UNSTORABLE = /[\0\p{Surrogate}]/u;
const line = z
  .string()
  .trim()
  .refine((value) => !UNSTORABLE.test(value), 'Has a character that is not text');

/** Strict, because a filter with a typo would otherwise return everything. */
export const listShipmentsV1Schema = z
  .strictObject({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    cursor: z.string().max(200).optional(),
    status: z.enum(SHIPMENT_STATUSES_V1).optional(),
    /** Part of our reference or of the customer's own. Empty is no filter. */
    q: line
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

const text = (max: number) => line.min(1).max(max);
/** We send null for what is not there, so we take it as well. */
const optionalText = (max: number) => line.max(max).nullish();
const millimetres = z.number().int().positive().max(5_000);

const newAddressV1Schema = z.strictObject({
  name: text(120),
  line1: text(200),
  line2: optionalText(200),
  city: text(100),
  region: text(50),
  postalCode: line.min(3).max(12),
  country: z.string().regex(/^[A-Z]{2}$/, 'Use two capital letters, such as US'),
  phone: optionalText(30),
});
export type NewAddressV1 = z.output<typeof newAddressV1Schema>;

/** Strict all the way down. Otherwise a misspelled field would be lost without a word. */
export const createShipmentV1Schema = z.strictObject({
  serviceLevel: z.enum(SERVICE_LEVELS_V1).default('standard'),
  origin: newAddressV1Schema,
  destination: newAddressV1Schema,
  parcels: z
    .array(
      z.strictObject({
        weightGrams: z.number().int().positive().max(2_000_000),
        lengthMm: millimetres,
        widthMm: millimetres,
        heightMm: millimetres,
        description: optionalText(200),
      }),
    )
    .min(1)
    .max(50),
  customerRef: text(100).nullish(),
});
export type CreateShipmentV1 = z.output<typeof createShipmentV1Schema>;

/** The body can be left out. */
export const cancelShipmentV1Schema = z.strictObject({ reason: text(500).nullish() }).default({});
export type CancelShipmentV1 = z.output<typeof cancelShipmentV1Schema>;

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
