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

/** `GET /api/shipments/:id`, and the answer to create and cancel. */
export interface ShipmentDetail extends ShipmentSummary {
  bookedAt: string | null;
  /** Null until the shipment is booked. */
  priceCents: number | null;
  /** The part of `priceCents` that is fuel. Null when there is no price. */
  fuelCents: number | null;
  currency: string;
  /** In travel order. Empty until the shipment is booked. */
  legs: ShipmentLegView[];
  parcels: ParcelView[];
  /** In the order we recorded it, so each `from` is the `to` of the entry before. */
  history: ShipmentHistoryEntry[];
}

export interface ShipmentLegView {
  id: string;
  sequence: number;
  carrier: { id: string; name: string };
  carrierService: string | null;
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
