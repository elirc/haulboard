import { z } from 'zod';

export const MAX_PAGE_SIZE = 100;

/** Cursor pagination, the default for lists. */
export const pageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(25),
  cursor: z.string().max(200).optional(),
});
export type PageQuery = z.infer<typeof pageQuerySchema>;

/** Search box of a list. An empty box is no filter. */
export const searchSchema = z
  .string()
  .trim()
  .max(100)
  .transform((text) => text || undefined)
  .optional();

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface ApiError {
  error: { code: string; message: string; details?: unknown; requestId?: string };
}

export const addressSchema = z.object({
  name: z.string().trim().min(1).max(120),
  line1: z.string().trim().min(1).max(200),
  line2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(1).max(100),
  region: z.string().trim().min(1).max(50),
  postalCode: z.string().trim().min(3).max(12),
  country: z.string().length(2).default('US'),
  phone: z.string().trim().max(30).optional(),
});
export type Address = z.infer<typeof addressSchema>;

export const parcelSchema = z.object({
  weightGrams: z.number().int().positive().max(2_000_000),
  lengthMm: z.number().int().positive().max(5_000),
  widthMm: z.number().int().positive().max(5_000),
  heightMm: z.number().int().positive().max(5_000),
  description: z.string().trim().max(200).optional(),
});
export type ParcelInput = z.infer<typeof parcelSchema>;

/** An IANA name such as `America/Chicago`. Offsets such as `-06:00` ignore summer time. */
export const timeZoneSchema = z
  .string()
  .regex(/^[A-Za-z]/, 'Use a name such as America/Chicago')
  .refine(isTimeZone, 'Unknown time zone');

function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}
