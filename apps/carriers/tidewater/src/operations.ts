import { zonesBetween } from '@haulboard/carrier-kit';
import { z } from 'zod';
import { fromChicago } from './chicago-time';
import { refuse } from './xml';

const address = z.object({ zip: z.string().trim().min(1), country: z.string().length(2) });
const measure = z.coerce.number().positive();
const unit = z.object({
  weightKg: measure,
  lengthCm: measure,
  widthCm: measure,
  heightCm: measure,
});

const RATE_CODES = ['LTL-STD', 'LTL-PRI'] as const;

export const rateRequest = z.object({
  Origin: address,
  Destination: address,
  Handling: z.object({ Unit: z.array(unit).min(1) }),
});

export const bookingRequest = rateRequest.extend({
  reference: z.string().trim().min(1),
  rateCode: z.enum(RATE_CODES),
});

/** For requests about one booking. */
export const proNumberRequest = z.object({ ProNumber: z.tuple([z.string()]) });

export const trackRequest = z.object({
  since: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
    .refine((time) => !Number.isNaN(fromChicago(time).getTime()), 'Not a time')
    .optional(),
  ProNumber: z.array(z.string()).min(1).max(50),
});

export type RateCode = (typeof RATE_CODES)[number];

export interface Rate {
  code: RateCode;
  days: number;
  /** With two decimals, for example "184.20". */
  total: string;
}

/** Checks what is inside the root element, or throws the fault. */
export function check<T>(schema: z.ZodType<T>, content: unknown): T {
  const result = schema.safeParse(content);
  if (result.success) return result.data;
  const problems = result.error.issues.map(
    ({ path, message }) => `${path.join('/') || 'request'}: ${message}`,
  );
  throw refuse('VAL-002', problems.join('; '));
}

export function rate(request: z.infer<typeof rateRequest>): Rate[] {
  const kg = request.Handling.Unit.reduce((total, { weightKg, lengthCm, widthCm, heightCm }) => {
    const bySize = (lengthCm * widthCm * heightCm) / 4000;
    return total + Math.max(weightKg, bySize);
  }, 0);
  const zones = zonesBetween(request.Origin.zip, request.Destination.zip);
  const dollars = (cents: number) => (Math.round(cents) / 100).toFixed(2);
  return [
    { code: 'LTL-STD', days: 3 + zones, total: dollars(8000 + 40 * kg + 400 * zones) },
    { code: 'LTL-PRI', days: 1 + zones, total: dollars(12000 + 50 * kg + 575 * zones) },
  ];
}
