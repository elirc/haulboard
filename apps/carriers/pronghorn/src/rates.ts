import { zonesBetween } from '@haulboard/carrier-kit';
import type { RateRequest, Service } from './schemas';

export interface Quote {
  service: Service;
  amountCents: number;
  currency: 'USD';
  transitDays: number;
}

/** Whole kilograms, by weight or by size, whichever is more. */
function billableKg({ parcels }: RateRequest): number {
  return parcels.reduce((total, { weightGrams, lengthMm, widthMm, heightMm }) => {
    const bySize = (lengthMm * widthMm * heightMm) / 5_000_000;
    return total + Math.ceil(Math.max(weightGrams / 1000, bySize));
  }, 0);
}

export function quote(request: RateRequest): Quote[] {
  const kg = billableKg(request);
  const zones = zonesBetween(request.from.postalCode, request.to.postalCode);
  return [
    {
      service: 'GROUND',
      amountCents: 780 + 100 * kg + 80 * zones,
      currency: 'USD',
      transitDays: 2 + zones,
    },
    {
      service: 'EXPRESS',
      amountCents: 1290 + 400 * kg + 200 * zones,
      currency: 'USD',
      transitDays: zones > 4 ? 2 : 1,
    },
  ];
}
