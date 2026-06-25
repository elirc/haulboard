import { json, Refusal } from '@haulboard/carrier-kit';
import { z } from 'zod';

const address = z.object({
  postalCode: z.string().trim().min(1),
  country: z.string().length(2),
});

const parcel = z.object({
  weightGrams: z.number().int().positive(),
  lengthMm: z.number().int().positive(),
  widthMm: z.number().int().positive(),
  heightMm: z.number().int().positive(),
});

export const rateRequest = z.object({
  from: address,
  to: address,
  parcels: z.array(parcel).min(1),
});

export const SERVICES = ['GROUND', 'EXPRESS'] as const;
export type Service = (typeof SERVICES)[number];

export const shipmentRequest = rateRequest.extend({
  service: z.enum(SERVICES),
  reference: z.string().trim().min(1),
});

export type RateRequest = z.infer<typeof rateRequest>;

export interface FieldError {
  field: string;
  message: string;
}

export function invalid(fields: FieldError[]): Refusal {
  return new Refusal(json(422, { error: { code: 'INVALID', fields } }));
}

/** Reads a JSON body, or throws the 422 answer. */
export function parseBody<T>(schema: z.ZodType<T>, body: string): T {
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    throw invalid([{ field: 'body', message: 'Not valid JSON' }]);
  }
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw invalid(
    result.error.issues.map(({ path, message }) => ({ field: path.join('.') || 'body', message })),
  );
}
