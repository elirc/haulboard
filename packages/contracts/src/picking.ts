import { z } from 'zod';
import { idSchema, quantitySchema } from './items';
import type { OrderPick } from './orders';
import type { BinRef } from './warehouses';

/** One stop of a picker: take these units from this bin. */
export interface PickTask extends OrderPick {
  order: { id: string; reference: string };
  /** Where the units went. Null until the task is done, or when there were none. */
  packingBin: BinRef | null;
}

/** `POST /api/warehouses/:id/picks/next`. Null when there is nothing left to pick. */
export interface NextPick {
  task: PickTask | null;
}

/**
 * `POST /api/picks/:id/confirm`. Fewer units than the task asks for is a short pick: the
 * rest is no longer reserved, and the order goes on without it.
 */
export const confirmPickSchema = z
  .object({
    pickedQuantity: quantitySchema.min(0),
    /** Where the picker put them down. Not needed when there were none. */
    packingBinId: idSchema.optional(),
  })
  .refine(({ pickedQuantity, packingBinId }) => pickedQuantity === 0 || packingBinId, {
    path: ['packingBinId'],
    message: 'Say in which packing bin you put them',
  });
export type ConfirmPickInput = z.infer<typeof confirmPickSchema>;
