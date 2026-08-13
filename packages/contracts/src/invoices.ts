import { z } from 'zod';
import { offsetPageQuerySchema, type ChargeType } from './billing';

export const INVOICE_STATUSES = ['issued', 'overdue', 'paid'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

/** `GET /api/invoices`, latest first. Customers only get their own. */
export const invoiceQuerySchema = offsetPageQuerySchema.extend({
  customerId: z.uuid().optional(),
  status: z.enum(INVOICE_STATUSES).optional(),
});
export type InvoiceQuery = z.infer<typeof invoiceQuerySchema>;

/**
 * `GET /api/invoices/:id`, and one row of the list. After the issue, only `status` and
 * what is paid change.
 */
export interface InvoiceView {
  id: string;
  /** "INV-2026-000123" */
  number: string;
  customerId: string;
  /** The customer on the day of issue. */
  billedTo: { name: string; email: string };
  /**
   * `overdue` from the day after `dueDate`, unless payments for all of it are under way.
   * Paying a part does not change it.
   */
  status: InvoiceStatus;
  currency: string;
  totalCents: number;
  paidCents: number;
  /**
   * In payments that are under way. What a customer can pay now is the total without
   * `paidCents` and `pendingCents`.
   */
  pendingCents: number;
  /** It has the charges from before this moment that were not on an earlier invoice. */
  periodEnd: string;
  issuedAt: string;
  /** The last day to pay, "2026-08-31". */
  dueDate: string;
  /** When the last part was paid. */
  paidAt: string | null;
}

/**
 * One row of `GET /api/invoices/:id/lines`, oldest first. `/lines.csv` has all of them in
 * one file.
 */
export interface InvoiceLineView {
  chargeId: string;
  type: ChargeType;
  description: string;
  /** Below zero for a credit. */
  amountCents: number;
  incurredAt: string;
  /** Null for a charge that has no shipment, such as storage. */
  shipment: { id: string; reference: string; customerRef: string | null } | null;
}
