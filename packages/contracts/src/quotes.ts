import { z } from 'zod';
import type { Address, ParcelInput } from './common';
import type { CustomerRef } from './customers';
import { createShipmentSchema, type ServiceLevel } from './shipments';

/** How long a quote can be booked. Its prices stay the same until then. */
export const QUOTE_VALID_DAYS = 7;

/**
 * `POST /api/quotes`. The answer compares all carriers and service levels. For a shipment
 * that exists already, use `POST /api/shipments/:id/quotes`, which needs no body.
 */
export const createQuoteSchema = createShipmentSchema.pick({
  customerId: true,
  origin: true,
  destination: true,
  parcels: true,
});
/** What the client sends. */
export type CreateQuoteRequest = z.input<typeof createQuoteSchema>;
export type CreateQuoteInput = z.output<typeof createQuoteSchema>;

/** `POST /api/quotes/:id/book`. The answer is the booked shipment. */
export const bookQuoteSchema = z.object({
  optionId: z.uuid(),
  /** For a shipment that exists already, leave it out to keep the one it has. */
  customerRef: createShipmentSchema.shape.customerRef,
});
export type BookQuoteInput = z.infer<typeof bookQuoteSchema>;

export interface QuoteOptionView {
  id: string;
  carrier: { id: string; name: string };
  /** The carrier's own name for the service. */
  carrierService: string;
  serviceLevel: ServiceLevel;
  /** For all parcels together, with fuel. */
  priceCents: number;
  /** The part of `priceCents` that is fuel. */
  fuelCents: number;
  currency: string;
  transitHours: number;
  /** What the carrier charges us. Only staff see it. */
  cost?: { cents: number; currency: string };
}

export interface MissingCarrierView {
  carrier: { id: string; name: string };
  /** `rejected`: does not take these parcels. After the others, a new quote can help. */
  reason: 'timeout' | 'unavailable' | 'rate_limited' | 'rejected';
}

/** `GET /api/quotes/:id`. */
export interface QuoteView {
  id: string;
  customer: CustomerRef;
  origin: Address;
  destination: Address;
  parcels: ParcelInput[];
  /** Cheapest first, and faster first when the price is the same. Can be empty. */
  options: QuoteOptionView[];
  /** Carriers that gave no answer, so the options may not be complete. */
  missing: MissingCarrierView[];
  createdAt: string;
  expiresAt: string;
  /** The shipment that this quote is for, or null when booking it makes a new one. */
  forShipmentId: string | null;
  /** Set once the quote is booked. That can happen only once. */
  shipmentId: string | null;
}
