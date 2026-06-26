import { zonesBetween } from '@haulboard/carrier-kit';
import { z } from 'zod';

const address = z.object({ postcode: z.string().trim().min(1), country: z.string().length(2) });

const parcel = z.object({
  kg: z.number().positive(),
  /** Length, width and height. */
  cm: z.tuple([z.number().positive(), z.number().positive(), z.number().positive()]),
});

export const rateParams = z.object({
  from: address,
  to: address,
  parcels: z.array(parcel).min(1),
});

export type Product = 'SAMEDAY' | 'NEXTDAY';

export interface Rate {
  product: Product;
  price: string;
  currency: 'USD';
  etaHours: number;
}

/** Kestrel is a regional courier: same day nearby, next day a little further, nothing beyond. */
export function ratesFor({ from, to, parcels }: z.infer<typeof rateParams>): Rate[] {
  const kg = parcels.reduce((total, item) => {
    const [length, width, height] = item.cm;
    return total + Math.ceil(Math.max(item.kg, (length * width * height) / 5000));
  }, 0);
  const zones = zonesBetween(from.postcode, to.postcode);
  const price = (cents: number) => (cents / 100).toFixed(2);

  const rates: Rate[] = [];
  if (zones === 0) {
    rates.push({ product: 'SAMEDAY', price: price(1300 + 180 * kg), currency: 'USD', etaHours: 6 });
  }
  if (zones <= 2) {
    const cents = 900 + 120 * kg + 150 * zones;
    rates.push({ product: 'NEXTDAY', price: price(cents), currency: 'USD', etaHours: 24 });
  }
  return rates;
}
