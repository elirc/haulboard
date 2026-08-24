import type { Prisma } from '@haulboard/db';

/** What the answers of this module show of a bin and of an item. */
export const binRef = { id: true, code: true, zone: true, kind: true } satisfies Prisma.BinSelect;
export const skuRef = { id: true, code: true, name: true } satisfies Prisma.SkuSelect;
