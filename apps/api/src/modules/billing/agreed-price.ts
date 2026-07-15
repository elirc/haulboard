import type { PriceBreakdown } from '@haulboard/contracts';

/**
 * Splits an agreed total into transport and fuel, in the proportions of the rate card.
 * The two always add up to what was agreed.
 */
export function splitAgreedPrice(
  agreedCents: number,
  card: Pick<PriceBreakdown, 'fuelCents' | 'totalCents'>,
): { baseCents: number; fuelCents: number } {
  const fuelCents = Math.round((agreedCents * card.fuelCents) / card.totalCents);
  return { baseCents: agreedCents - fuelCents, fuelCents };
}
