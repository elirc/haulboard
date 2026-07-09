import { z } from 'zod';
import { addressSchema, MAX_PAGE_SIZE, parcelSchema } from './common';

const serviceLevel = z.enum(['economy', 'standard', 'express', 'same_day']);
const currency = z.string().regex(/^[A-Z]{3}$/, 'Use a three-letter currency code');
/** A calendar day in UTC, "2026-07-01". */
const day = z.iso.date().refine((value) => value >= '2000-01-01', 'Use a date after 2000');

/** Zone 1 is local. 2 to 7 grow with the distance. 8 is coast to coast and offshore. */
export const MAX_ZONE = 8;

/** Page numbers, for lists that people browse and that stay short. */
export const offsetPageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(25),
});
export type OffsetPageQuery = z.infer<typeof offsetPageQuerySchema>;

export interface OffsetPage<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export const rateCardQuerySchema = offsetPageQuerySchema.extend({
  /** An account id, or "default" for the cards that apply to everybody else. */
  customerId: z.union([z.uuid(), z.literal('default')]).optional(),
  activeOn: day.optional(),
});
export type RateCardQuery = z.infer<typeof rateCardQuerySchema>;

export const rateCardLineSchema = z.object({
  serviceLevel,
  zone: z.number().int().min(1).max(MAX_ZONE),
  /** Top of the weight band in whole pounds, included. */
  maxWeightLb: z.number().int().positive().max(100_000),
  priceCents: z.number().int().positive().max(10_000_000),
});
export type RateCardLineInput = z.infer<typeof rateCardLineSchema>;

const lines = z
  .array(rateCardLineSchema)
  .min(1)
  .max(2000)
  .superRefine((all, ctx) => {
    const seen = new Set<string>();
    all.forEach((line, index) => {
      const band = `${line.serviceLevel}, zone ${line.zone}, up to ${line.maxWeightLb} lb`;
      if (seen.has(band)) {
        ctx.addIssue({ code: 'custom', path: [index], message: `Two prices for ${band}` });
      }
      seen.add(band);
    });
  });

export const createRateCardSchema = z
  .object({
    /** Null makes it the default card. It has to be said, so that nobody does it by accident. */
    customerId: z.uuid().nullable(),
    name: z.string().trim().min(1).max(120),
    /** The customer's own currency. A card in another one never applies to them. */
    currency,
    /** Today at the earliest. */
    validFrom: day,
    /** Last day, included. Null means until further notice. */
    validTo: day.nullable().default(null),
    /** Hundredths of a percent of the base price: 1250 is 12.5%. */
    fuelSurchargeBps: z.number().int().min(0).max(10_000).default(0),
    lines,
  })
  .refine((card) => card.validTo === null || card.validTo >= card.validFrom, {
    path: ['validTo'],
    message: 'The last day is before the first day',
  });
export type CreateRateCardInput = z.input<typeof createRateCardSchema>;

export const replaceRateCardLinesSchema = z.object({ lines });
export type ReplaceRateCardLinesInput = z.infer<typeof replaceRateCardLinesSchema>;

export const endRateCardSchema = z.object({ validTo: day });
export type EndRateCardInput = z.infer<typeof endRateCardSchema>;

export interface RateCardSummary {
  id: string;
  customerId: string | null;
  name: string;
  currency: string;
  validFrom: string;
  validTo: string | null;
  fuelSurchargeBps: number;
  createdAt: string;
}

export interface RateCardDetail extends RateCardSummary {
  lines: RateCardLineInput[];
}

const place = addressSchema.pick({ postalCode: true, country: true });

export const priceCheckSchema = z.object({
  customerId: z.uuid(),
  currency,
  serviceLevel,
  origin: place,
  destination: place,
  parcels: z.array(parcelSchema).min(1).max(100),
  shipDate: day.optional(),
});
export type PriceCheckInput = z.input<typeof priceCheckSchema>;

export interface PriceBreakdown {
  rateCardId: string;
  currency: string;
  zone: number;
  baseCents: number;
  fuelCents: number;
  /** Always `baseCents + fuelCents`. */
  totalCents: number;
  /** In the order of the request. */
  parcels: { billableWeightLb: number; priceCents: number }[];
}
