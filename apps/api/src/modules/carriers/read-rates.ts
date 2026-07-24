import type { z } from 'zod';
import { CarrierUnavailable } from './carrier-errors';
import { readEach } from './http/carrier-http-client';

/**
 * Reads the rates of a carrier one at a time, and leaves out the ones that we cannot read.
 * When that is all of them, it is an outage. An empty list would mean that the carrier does
 * not serve the route, and nobody would notice that its offers are missing.
 */
export function readRates<T>(carrierId: string, items: unknown[], schema: z.ZodType<T>): T[] {
  const rates = readEach(items, schema, `a rate of ${carrierId}`);
  if (items.length > 0 && rates.length === 0) {
    throw new CarrierUnavailable(carrierId, `${carrierId} sent only rates that we cannot read`);
  }
  return rates;
}
