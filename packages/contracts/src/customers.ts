import { z } from 'zod';
import { addressSchema, pageQuerySchema, searchSchema, type Address } from './common';

export const CUSTOMER_STATUSES = ['active', 'suspended', 'closed'] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];

/**
 * When an account gets its invoices: once a month, or after each delivery. With
 * `per_delivery`, charges that come later wait for the next invoice.
 */
export const BILLING_CYCLES = ['monthly', 'per_delivery'] as const;
export type BillingCycle = (typeof BILLING_CYCLES)[number];

/** Enough to name an account in a list or a heading. */
export interface CustomerRef {
  id: string;
  code: string;
  name: string;
}

/** `GET /api/customers/:id`, and one row of the list. */
export interface CustomerView extends CustomerRef {
  /** Only an active customer can create and book shipments. */
  status: CustomerStatus;
  currency: string;
  billingEmail: string;
  paymentTermsDays: number;
  billingCycle: BillingCycle;
  createdAt: string;
}

/** `GET /api/customers`, for staff, newest first. */
export const listCustomersQuerySchema = pageQuerySchema.extend({
  status: z.enum(CUSTOMER_STATUSES).optional(),
  /** Part of the code or the name. */
  q: searchSchema,
});
export type ListCustomersQuery = z.output<typeof listCustomersQuerySchema>;

/** `POST /api/customers`, for admins. */
export const createCustomerSchema = z.object({
  /** Short name used on papers and in lists, such as `FERNWOOD`. It never changes. */
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9-]{3,20}$/, 'Use 3 to 20 letters, digits or dashes'),
  name: z.string().trim().min(1).max(120),
  billingEmail: z.string().trim().toLowerCase().pipe(z.email()),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/, 'Use a three-letter currency code')
    .default('USD'),
  paymentTermsDays: z.number().int().min(0).max(120).default(30),
  billingCycle: z.enum(BILLING_CYCLES).default('monthly'),
});
/** What the client sends. */
export type CreateCustomerRequest = z.input<typeof createCustomerSchema>;
/** What the service gets, with the defaults filled in. */
export type CreateCustomerInput = z.output<typeof createCustomerSchema>;

/** `POST /api/customers/:id/suspend`, for admins. The reason goes to the audit log. */
export const suspendCustomerSchema = z.object({
  reason: z.string().trim().min(1).max(500),
});
export type SuspendCustomerInput = z.infer<typeof suspendCustomerSchema>;

/** Body of `POST` and `PUT` on `/api/customers/:id/addresses`. */
export const saveAddressSchema = addressSchema.extend({
  /** How the customer finds it again: "Main warehouse". */
  label: z.string().trim().min(1).max(60),
});
export type SaveAddressRequest = z.input<typeof saveAddressSchema>;
export type SaveAddressInput = z.output<typeof saveAddressSchema>;

/** Shipments copy the address, so changing or archiving one never changes a shipment. */
export interface SavedAddress extends Address {
  id: string;
  label: string;
  createdAt: string;
}
