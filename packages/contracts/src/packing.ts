import { z } from 'zod';
import { parcelSchema } from './common';
import { EACH_ITEM_ONCE, eachItemOnce, idSchema, MAX_LINES, quantitySchema } from './items';
import { MAX_PARCELS } from './shipments';

/**
 * `POST /api/orders/:id/pack`. All packages of the order at once: together they hold
 * exactly what was picked, and each becomes a parcel of the shipment.
 */
export const packOrderSchema = z.object({
  packages: z
    .array(
      parcelSchema.omit({ description: true }).extend({
        lines: z
          .array(z.object({ skuId: idSchema, quantity: quantitySchema.min(1) }))
          .min(1)
          .max(MAX_LINES)
          .refine(eachItemOnce, EACH_ITEM_ONCE),
      }),
    )
    .min(1)
    .max(MAX_PARCELS),
});
export type PackOrderInput = z.infer<typeof packOrderSchema>;
