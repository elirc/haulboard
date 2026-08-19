import type { InvoiceView } from '@haulboard/contracts';

type Amounts = Pick<InvoiceView, 'totalCents' | 'paidCents' | 'pendingCents'>;

/** What we still wait for. A payment that is under way does not count yet. */
export const openCents = ({ totalCents, paidCents }: Amounts) => totalCents - paidCents;

/** What the customer can pay now. A payment that is under way keeps its part. */
export const payableCents = (invoice: Amounts) => openCents(invoice) - invoice.pendingCents;

/**
 * How long to wait before we ask again about a payment that is under way. The answer normally
 * takes seconds. When it takes longer, the provider has a problem, and that can last hours. So
 * we slow down after a minute and stop after six: every request keeps the session alive, also
 * when nobody sits in front of the screen.
 */
export function pollDelay(loads: number): number | false {
  if (loads < 30) return 2000;
  return loads < 40 && 30_000;
}
