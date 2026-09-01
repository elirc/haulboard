import { z } from 'zod';
import { addressSchema, pageQuerySchema, searchSchema, type Address } from './common';
import type { CustomerRef } from './customers';
import { EACH_ITEM_ONCE, eachItemOnce, idSchema, MAX_LINES, quantitySchema } from './items';
import type { ShipmentStatus } from './shipment-status';
import { serviceLevelSchema, type ServiceLevel } from './shipments';
import type { BinRef, SkuRef, WarehouseRef } from './warehouses';

/**
 * `new` until stock is reserved for it, `allocated` when every unit has a bin, `picking`
 * from the first task that somebody takes, `picked` when no task is left, `packed` when it
 * is in packages and has a shipment, `dispatched` when it has left the building.
 * `cancelled` when not one unit could be found.
 */
export const ORDER_STATUSES = [
  'new',
  'allocated',
  'picking',
  'picked',
  'packed',
  'dispatched',
  'cancelled',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PICK_STATUSES = ['open', 'claimed', 'done'] as const;
export type PickStatus = (typeof PICK_STATUSES)[number];

/** `POST /api/orders`. Asks us to send stock that we hold. */
export const createOrderSchema = z.object({
  /** Staff have to name the account. Ignored for customers, who only have one. */
  customerId: idSchema.optional(),
  warehouseId: idSchema,
  shipTo: addressSchema,
  serviceLevel: serviceLevelSchema.default('standard'),
  /** The customer's own number, such as the order in their shop. */
  customerRef: z.string().trim().min(1).max(100).optional(),
  lines: z
    .array(z.object({ skuId: idSchema, quantity: quantitySchema.min(1) }))
    .min(1)
    .max(MAX_LINES)
    .refine(eachItemOnce, EACH_ITEM_ONCE),
});
/** What the client sends. */
export type CreateOrderRequest = z.input<typeof createOrderSchema>;
/** What the service gets, with the defaults filled in. */
export type CreateOrderInput = z.output<typeof createOrderSchema>;

/** `GET /api/orders`, newest first. */
export const listOrdersQuerySchema = pageQuerySchema.extend({
  status: z.enum(ORDER_STATUSES).optional(),
  warehouseId: idSchema.optional(),
  /** For staff. Ignored for customers. */
  customerId: idSchema.optional(),
  /** Part of our reference or of the customer's own. */
  q: searchSchema,
});
export type ListOrdersQuery = z.output<typeof listOrdersQuerySchema>;

export interface OrderSummary {
  id: string;
  reference: string;
  customer: CustomerRef;
  customerRef: string | null;
  warehouse: WarehouseRef;
  status: OrderStatus;
  serviceLevel: ServiceLevel;
  shipTo: Address;
  allocatedAt: string | null;
  pickedAt: string | null;
  packedAt: string | null;
  dispatchedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
}

export interface OrderLine {
  sku: SkuRef;
  quantity: number;
  /** So far. Less than `quantity` in a picked order when some could not be found. */
  pickedQuantity: number;
}

/** So many units of one item from one bin. A line has several when no bin has enough. */
export interface OrderPick {
  id: string;
  sku: SkuRef;
  bin: BinRef;
  quantity: number;
  status: PickStatus;
  /** Null until the task is done. */
  pickedQuantity: number | null;
  /** Where the units went. Null until the task is done, or when there were none. */
  packingBin: BinRef | null;
}

export interface OrderPackage {
  id: string;
  /** 1, 2, 3 within the order. */
  number: number;
  weightGrams: number;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  /** By item code. */
  lines: { sku: SkuRef; quantity: number }[];
}

export interface OrderShipment {
  id: string;
  reference: string;
  status: ShipmentStatus;
}

/** `GET /api/orders/:id`, and the answer to every change of the order. */
export interface OrderDetail extends OrderSummary {
  /** By item code. */
  lines: OrderLine[];
  /** By bin. Only for staff, like all bins. Empty until the order is allocated. */
  picks?: OrderPick[];
  /** Empty until the order is packed. */
  packages: OrderPackage[];
  /** Takes the packages. Null until the order is packed. */
  shipment: OrderShipment | null;
}
