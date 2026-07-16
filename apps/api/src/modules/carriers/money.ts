import { z } from 'zod';

/**
 * Reads "184.20" as 18420 cents. The amount never becomes a fraction on the way, because
 * fractions cannot hold most prices: `1.15 * 100` is 114.99999999999999.
 */
export const decimalToCents = z
  .string()
  .regex(/^\d{1,9}\.\d{2}$/)
  .transform((amount) => Number(amount.replace('.', '')));
