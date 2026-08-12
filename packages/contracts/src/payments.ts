import { z } from 'zod';

export const PAYMENT_STATUSES = ['pending', 'succeeded', 'failed'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/**
 * What the form of a real payment provider would give us for a card. We never see a card
 * number. The mock provider knows these two and refuses every other token.
 */
export const TEST_CARDS = [
  { token: 'tok_test_ok', label: 'Test card' },
  { token: 'tok_test_declined', label: 'Test card that the bank refuses' },
] as const;

/**
 * Header of `POST /api/invoices/:id/payments`. Make a new one for each payment, and send the
 * same one again when no answer came: then the customer cannot pay twice.
 */
export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';
export const idempotencyKeySchema = z
  .string({ error: `Send a header ${IDEMPOTENCY_KEY_HEADER}` })
  .regex(/^[\w-]{16,100}$/, 'Use 16 to 100 letters, digits, "-" or "_"');

/** All of what is open, or a part of it, in the currency of the invoice. */
export const payInvoiceSchema = z.object({
  amountCents: z.number().int().positive(),
  cardToken: z.string().min(1).max(200),
});
export type PayInvoiceInput = z.infer<typeof payInvoiceSchema>;

/**
 * The answer of `POST /api/invoices/:id/payments`, and one row of the list, latest first. A
 * new payment is `pending` until the provider has answered, normally for a few seconds.
 */
export interface PaymentView {
  id: string;
  invoiceId: string;
  status: PaymentStatus;
  amountCents: number;
  /** Why it failed, for the customer. */
  failureReason: string | null;
  createdAt: string;
  completedAt: string | null;
}
