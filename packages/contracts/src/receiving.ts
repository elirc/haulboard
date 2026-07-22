import { z } from 'zod';
import { pageQuerySchema, searchSchema } from './common';
import type { CustomerRef } from './customers';
import type { BinRef, BinStock, SkuRef, WarehouseRef } from './warehouses';

/**
 * `expected` when somebody announced it, `arrived` when the goods stand on the dock,
 * `counting` from the first count, `completed` when what was counted is in stock.
 */
export const RECEIPT_STATUSES = ['expected', 'arrived', 'counting', 'completed'] as const;
export type ReceiptStatus = (typeof RECEIPT_STATUSES)[number];

/** Ids are compared with each other here, and PostgreSQL returns them in lower case. */
const id = z.uuid().toLowerCase();

const quantity = z.number().int().max(1_000_000);

const eachSkuOnce = (lines: { skuId: string }[]) =>
  new Set(lines.map(({ skuId }) => skuId)).size === lines.length;
const ONCE = 'Name each item once, with its total';

/** `POST /api/receipts`. Announces goods that are on their way to a warehouse. */
export const createReceiptSchema = z.object({
  /** Staff have to name the account. Ignored for customers, who only have one. */
  customerId: id.optional(),
  warehouseId: id,
  /** The customer's own number, such as a purchase order. */
  customerRef: z.string().trim().min(1).max(100).optional(),
  /** A day in the time zone of the warehouse. */
  expectedOn: z.iso.date().optional(),
  lines: z
    .array(z.object({ skuId: id, expectedQuantity: quantity.min(1) }))
    .min(1)
    .max(200)
    .refine(eachSkuOnce, ONCE),
});
export type CreateReceiptInput = z.infer<typeof createReceiptSchema>;

/** `GET /api/receipts`, newest first. */
export const listReceiptsQuerySchema = pageQuerySchema.extend({
  status: z.enum(RECEIPT_STATUSES).optional(),
  warehouseId: id.optional(),
  /** For staff. Ignored for customers. */
  customerId: id.optional(),
  /** Part of our reference or of the customer's own. */
  q: searchSchema,
});
export type ListReceiptsQuery = z.output<typeof listReceiptsQuerySchema>;

/** `POST /api/receipts/:id/arrive`. Sent again, it corrects the bin. */
export const arriveReceiptSchema = z.object({ dockBinId: id });
export type ArriveReceiptInput = z.infer<typeof arriveReceiptSchema>;

/**
 * `POST /api/receipts/:id/counts`. The total that was counted, not an addition to an
 * earlier count. Lines that are left out stay as they are, and an item that nobody
 * announced gets a line of its own.
 *
 * `previousCount` is what the person saw, null when nobody had counted the item yet. It
 * is refused when somebody else has counted in between, so that no count is lost.
 * The same person can send the same count again.
 */
export const countReceiptSchema = z.object({
  lines: z
    .array(
      z.object({
        skuId: id,
        countedQuantity: quantity.min(0),
        previousCount: quantity.min(0).nullable(),
      }),
    )
    .min(1)
    .max(200)
    .refine(eachSkuOnce, ONCE),
});
export type CountReceiptInput = z.infer<typeof countReceiptSchema>;

export interface ReceiptSummary {
  id: string;
  reference: string;
  customer: CustomerRef;
  customerRef: string | null;
  warehouse: WarehouseRef;
  status: ReceiptStatus;
  /** `2026-07-20`, a day in the time zone of the warehouse. */
  expectedOn: string | null;
  arrivedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface ReceiptLine {
  sku: SkuRef;
  /** 0 for an item that came without being announced. Customers see it when it is completed. */
  expectedQuantity: number;
  /** Null until somebody has counted it, and for customers until the receipt is completed. */
  countedQuantity: number | null;
  /** Counted minus expected: -2 when two are missing. Null until it is counted. */
  difference: number | null;
}

/** `GET /api/receipts/:id`, and the answer to every step. */
export interface ReceiptDetail extends ReceiptSummary {
  /** Where the goods stand. Only for staff, like all bins. Null until they arrive. */
  dockBin?: BinRef | null;
  /** By item code. */
  lines: ReceiptLine[];
}

/** `GET /api/warehouses/:id/putaway` */
export const listPutawayQuerySchema = pageQuerySchema.pick({ limit: true }).extend({
  /** Part of the item's code or name. */
  q: searchSchema,
});
export type ListPutawayQuery = z.output<typeof listPutawayQuerySchema>;

/** A storage bin that would suit. The person at the shelf may choose another one. */
export interface PutawaySuggestion {
  bin: BinRef;
  /** `same_sku`: it already holds this item. `empty`: it holds nothing. */
  reason: 'same_sku' | 'empty';
}

/** One item in one dock bin. Only `available` units can be put away. */
export interface PutawayItem extends BinStock {
  sku: SkuRef;
  customer: CustomerRef;
  /** Null when no bin has the item and none is empty. */
  suggestion: PutawaySuggestion | null;
}

/**
 * A list of work, always read from the top: what is put away disappears from it. So
 * it has a total and no cursor.
 */
export interface PutawayList {
  items: PutawayItem[];
  /** Including those after `limit`. */
  total: number;
}

/**
 * `POST /api/warehouses/:id/putaway`. "The dock had 50, I took 20 to A-01." When the
 * dock no longer has 50, nothing moves, so a form that is sent twice counts once.
 */
export const putAwaySchema = z.object({
  skuId: id,
  fromBinId: id,
  toBinId: id,
  quantity: quantity.min(1),
  /** `onHand` of the dock bin, as the person saw it. */
  expectedOnHand: quantity.min(1),
});
export type PutAwayInput = z.infer<typeof putAwaySchema>;
