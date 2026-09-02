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
    q: line
      .max(100)
      .transform((text) => text || undefined)
      .optional()
      .describe('Part of our reference or of your own. Empty is no filter'),
    createdFrom: instant.optional().describe('Included'),
    createdTo: instant
      .optional()
      .describe('Not included, so that one day can end where the next one begins'),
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

/*
 * The answers. They are schemas, because the OpenAPI document is made from them, and because
 * the tests compare what we really send with them.
 */

const time = z.iso.datetime();
const status = z.enum(SHIPMENT_STATUSES_V1).describe('More values can be added');

export const addressV1Schema = z.object({
  name: z.string(),
  line1: z.string(),
  line2: z.string().nullable(),
  city: z.string(),
  region: z.string(),
  postalCode: z.string(),
  country: z.string().describe('Two capital letters, such as US'),
  phone: z.string().nullable(),
});
export type AddressV1 = z.output<typeof addressV1Schema>;

/** One shipment in the list. */
export const shipmentV1Schema = z.object({
  id: z.uuid(),
  reference: z.string().describe('Our number, such as SHP-00012345'),
  customerRef: z.string().nullable().describe('Your own number'),
  status,
  statusSince: time.describe('When the current status began'),
  serviceLevel: z.enum(SERVICE_LEVELS_V1).describe('More values can be added'),
  origin: addressV1Schema,
  destination: addressV1Schema,
  promisedAt: time.nullable(),
  estimatedAt: time.nullable(),
  deliveredAt: time.nullable(),
  createdAt: time,
});
export type ShipmentV1 = z.output<typeof shipmentV1Schema>;

export const shipmentPageV1Schema = z.object({
  items: z.array(shipmentV1Schema),
  nextCursor: z.string().nullable().describe('Null on the last page'),
});

export const shipmentDetailV1Schema = shipmentV1Schema.extend({
  bookedAt: time.nullable(),
  price: z
    .object({ amountCents: z.number().int(), currency: z.string() })
    .nullable()
    .describe('Null until the shipment is booked'),
  legs: z
    .array(
      z.object({
        carrier: z.object({ id: z.string(), name: z.string() }),
        service: z.string().nullable(),
        trackingNumber: z.string().nullable(),
        status,
      }),
    )
    .describe('In travel order. Empty until the shipment is booked'),
  parcels: z.array(
    z.object({
      id: z.uuid(),
      weightGrams: z.number().int(),
      lengthMm: z.number().int(),
      widthMm: z.number().int(),
      heightMm: z.number().int(),
      description: z.string().nullable(),
    }),
  ),
  history: z
    .array(
      z.object({
        status,
        occurredAt: time,
        reason: z.string().nullable(),
      }),
    )
    .describe('In the order in which we heard about it'),
});
export type ShipmentDetailV1 = z.output<typeof shipmentDetailV1Schema>;

export const errorV1Schema = z.object({
  error: z.object({
    code: z.string().describe('Decide by this. More values can be added'),
    message: z.string().describe('For people. It can change'),
    details: z.unknown().optional(),
    requestId: z.string().optional().describe('Tell us this when you need help'),
  }),
});
