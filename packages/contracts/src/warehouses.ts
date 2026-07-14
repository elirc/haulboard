import { z } from 'zod';
import { addressSchema, pageQuerySchema, searchSchema, type Address } from './common';

/** What people read on labels and shelves: `CHI1`, `A-01-3`. Stored in upper case. */
const locationCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9-]{0,19}$/, 'Use letters, digits and dashes, 20 at most');

/** An IANA name such as `America/Chicago`. Offsets such as `-06:00` ignore summer time. */
const timeZone = z
  .string()
  .regex(/^[A-Za-z]/, 'Use a name such as America/Chicago')
  .refine(isTimeZone, 'Unknown time zone');

export const createWarehouseSchema = z.object({
  code: locationCode,
  name: z.string().trim().min(1).max(120),
  timeZone,
  address: addressSchema,
});
export type CreateWarehouseInput = z.infer<typeof createWarehouseSchema>;

export interface Warehouse {
  id: string;
  code: string;
  name: string;
  timeZone: string;
  address: Address;
  createdAt: string;
}

/** Enough to name a warehouse in a list or a heading. */
export type WarehouseRef = Pick<Warehouse, 'id' | 'code' | 'name'>;

/** Goods arrive in `dock` bins, wait in `storage` bins and leave from `packing` bins. */
export const BIN_KINDS = ['dock', 'storage', 'packing'] as const;
export type BinKind = (typeof BIN_KINDS)[number];

export const createBinSchema = z.object({
  code: locationCode,
  zone: locationCode,
  kind: z.enum(BIN_KINDS),
});
export type CreateBinInput = z.infer<typeof createBinSchema>;

export const listBinsQuerySchema = pageQuerySchema.extend({
  kind: z.enum(BIN_KINDS).optional(),
});
export type ListBinsQuery = z.infer<typeof listBinsQuerySchema>;

export interface Bin {
  id: string;
  warehouseId: string;
  code: string;
  zone: string;
  kind: BinKind;
  createdAt: string;
}

export type BinRef = Pick<Bin, 'id' | 'code' | 'zone' | 'kind'>;

export const createSkuSchema = z.object({
  /** Staff name the account. Ignored for customers, who always write to their own. */
  customerId: z.uuid().optional(),
  code: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(200),
});
export type CreateSkuInput = z.infer<typeof createSkuSchema>;

export const listSkusQuerySchema = pageQuerySchema.extend({
  /** For staff. */
  customerId: z.uuid().optional(),
  /** Part of the code or the name. */
  q: searchSchema,
});
export type ListSkusQuery = z.infer<typeof listSkusQuerySchema>;

export interface Sku {
  id: string;
  customerId: string;
  /** The customer's own item code. */
  code: string;
  name: string;
  createdAt: string;
}

export type SkuRef = Pick<Sku, 'id' | 'code' | 'name'>;

export interface StockTotals {
  onHand: number;
  /** Promised to orders. */
  reserved: number;
  /** `onHand - reserved` */
  available: number;
}

export interface BinStock extends StockTotals {
  bin: BinRef;
}

export interface WarehouseStock extends StockTotals {
  warehouse: WarehouseRef;
  /** Only for staff. Customers see totals per warehouse. */
  bins?: BinStock[];
}

/** Bins and warehouses that hold none of the SKU are left out. */
export interface SkuStock extends StockTotals {
  sku: Sku;
  warehouses: WarehouseStock[];
}

const stockCount = z.number().int().min(0).max(1_000_000);

/**
 * "The system said 50, I counted 47." The first number protects the second: if
 * the stock changed in between, or the form is sent twice, nothing is adjusted.
 */
export const adjustStockSchema = z
  .object({
    skuId: z.uuid(),
    binId: z.uuid(),
    expectedOnHand: stockCount,
    countedOnHand: stockCount,
    reason: z.string().trim().min(3).max(300),
  })
  .refine((input) => input.countedOnHand !== input.expectedOnHand, {
    path: ['countedOnHand'],
    message: 'This is what we already have, there is nothing to adjust',
  });
export type AdjustStockInput = z.infer<typeof adjustStockSchema>;

export interface AdjustedStock extends StockTotals {
  skuId: string;
  binId: string;
}

function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}
