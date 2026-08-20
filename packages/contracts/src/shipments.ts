import { z } from 'zod';
import type { Role } from './auth';
import { addressSchema, pageQuerySchema, parcelSchema, searchSchema, type Address } from './common';
import type { CustomerRef } from './customers';
import {
  canTransition,
  SHIPMENT_STATUSES,
  type ShipmentStatus,
  type StatusSource,
} from './shipment-status';

export const SERVICE_LEVELS = ['economy', 'standard', 'express', 'same_day'] as const;
export type ServiceLevel = (typeof SERVICE_LEVELS)[number];
export const serviceLevelSchema = z.enum(SERVICE_LEVELS);

export const MAX_PARCELS = 50;

/** `POST /api/shipments`. The shipment starts as `created`, without legs. */
export const createShipmentSchema = z.object({
  /** Staff have to name the account. Ignored for customers, who only have one. */
  customerId: z.uuid().optional(),
  serviceLevel: serviceLevelSchema.default('standard'),
  origin: addressSchema,
  destination: addressSchema,
  parcels: z.array(parcelSchema).min(1).max(MAX_PARCELS),
  /** The customer's own number, such as a purchase order. */
  customerRef: z.string().trim().min(1).max(100).optional(),
});
/** What the client sends. */
export type CreateShipmentRequest = z.input<typeof createShipmentSchema>;
/** What the service gets, with the defaults filled in. */
export type CreateShipmentInput = z.output<typeof createShipmentSchema>;

/** `GET /api/shipments`, newest first. */
export const listShipmentsQuerySchema = pageQuerySchema
  .extend({
    status: z.enum(SHIPMENT_STATUSES).optional(),
    /** For staff. Ignored for customers. */
    customerId: z.uuid().optional(),
    /** Part of our reference or of the customer's own. */
    q: searchSchema,
    /** Inclusive. */
    createdFrom: z.iso.datetime({ offset: true }).optional(),
    /** Exclusive, so that one day ends where the next begins. */
    createdTo: z.iso.datetime({ offset: true }).optional(),
  })
  .refine(
    ({ createdFrom, createdTo }) =>
      !createdFrom || !createdTo || new Date(createdFrom) < new Date(createdTo),
    { path: ['createdTo'], message: 'Must be later than createdFrom' },
  );
export type ListShipmentsQuery = z.output<typeof listShipmentsQuerySchema>;

/** `POST /api/shipments/:id/cancel`. The body can be left out. */
export const cancelShipmentSchema = z
  .object({ reason: z.string().trim().min(1).max(500).optional() })
  .default({});
export type CancelShipmentInput = z.infer<typeof cancelShipmentSchema>;

/**
 * Customers can cancel until pickup. Dispatchers can also cancel a shipment with an
 * exception. The API and the cancel button both ask here.
 */
export function canCancel(status: ShipmentStatus, role: Role): boolean {
  if (role === 'customer') return status === 'created' || status === 'booked';
  return (role === 'dispatcher' || role === 'admin') && canTransition(status, 'cancelled');
}

/**
 * `PUT /api/shipments/:id/legs`, in travel order. For dispatchers, from the booking until
 * the first pickup. The legs that are there now are replaced, and their labels voided.
 */
export const replaceLegsSchema = z
  .object({
    legs: z
      .array(
        z.object({
          carrierId: z.string().trim().min(1).max(50),
          /** The carrier's name for the service. Our own fleet has none. */
          carrierService: z.string().trim().min(1).max(100).optional(),
          /** Where the goods change hands after this leg. Every leg but the last has one. */
          handOver: addressSchema.optional(),
        }),
      )
      .min(1)
      .max(5),
  })
  .superRefine(({ legs }, ctx) => {
    legs.forEach(({ handOver }, index) => {
      const isLast = index === legs.length - 1;
      if (isLast === (handOver === undefined)) return;
      const message = isLast
        ? 'The last leg ends at the destination'
        : 'Say where the goods change hands';
      ctx.addIssue({ code: 'custom', path: ['legs', index, 'handOver'], message });
    });
  });
export type ReplaceLegsRequest = z.input<typeof replaceLegsSchema>;
export type ReplaceLegsInput = z.output<typeof replaceLegsSchema>;

/** One row of the list. Times are ISO 8601 in UTC. */
export interface ShipmentSummary {
  id: string;
  reference: string;
  customer: CustomerRef;
  customerRef: string | null;
  status: ShipmentStatus;
  /** When the current status began, by the clock of whoever reported it. */
  statusOccurredAt: string;
  serviceLevel: ServiceLevel;
  origin: Address;
  destination: Address;
  promisedAt: string | null;
  estimatedAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
}

/**
 * The date to show while a shipment is on its way. Null when none is still ahead. The
 * estimate is a median, so it passes for about half of all shipments, and the date that the
 * carrier promised can still be right then.
 *
 * The pages show the day and not the hour. So a date counts until its day is over, in the
 * time zone of the device, like the day that the page shows.
 */
export function expectedDate(
  { estimatedAt, promisedAt }: Pick<ShipmentSummary, 'estimatedAt' | 'promisedAt'>,
  now = new Date(),
): string | null {
  const endOfDay = (date: string) => new Date(date).setHours(24, 0, 0, 0);
  return [estimatedAt, promisedAt].find((date) => date && endOfDay(date) > now.getTime()) ?? null;
}

/** `GET /api/shipments/:id`, and the answer to create and cancel. */
export interface ShipmentDetail extends ShipmentSummary {
  bookedAt: string | null;
  /** Null until the shipment is booked. */
  priceCents: number | null;
  /** The part of `priceCents` that is fuel. Null when there is no price. */
  fuelCents: number | null;
  currency: string;
  /** In travel order. Empty until the shipment is booked. Replaced legs are left out. */
  legs: ShipmentLegView[];
  parcels: ParcelView[];
  /** In the order we recorded it, so each `from` is the `to` of the entry before. */
  history: ShipmentHistoryEntry[];
}

export interface ShipmentLegView {
  id: string;
  /** From 1, without gaps. */
  sequence: number;
  carrier: { id: string; name: string };
  carrierService: string | null;
  /** Null until the carrier has booked the leg, and always for our own fleet. */
  trackingNumber: string | null;
  status: ShipmentStatus;
  statusOccurredAt: string;
  origin: Address;
  destination: Address;
}

export interface ParcelView {
  id: string;
  weightGrams: number;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  description: string | null;
}

export interface ShipmentHistoryEntry {
  id: string;
  /** Null for the first entry, when the shipment was created. */
  from: ShipmentStatus | null;
  to: ShipmentStatus;
  source: StatusSource;
  reason: string | null;
  /** When it happened. */
  occurredAt: string;
  /** When we heard about it. */
  recordedAt: string;
}
