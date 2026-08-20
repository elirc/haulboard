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
 *
 * `since` is when the page was opened, or when somebody last tried to pay on it.
 */
export function pollDelay(since: number): number | false {
  const minutes = (Date.now() - since) / 60_000;
  if (minutes < 1) return 2000;
  return minutes < 6 && 30_000;
}
