import { z } from 'zod';

// Shared by the schemas that list items: receipts and orders. Not part of the contracts.

/** Ids are compared with each other, and PostgreSQL returns them in lower case. */
export const idSchema = z.uuid().toLowerCase();

export const quantitySchema = z.number().int().max(1_000_000);

export const MAX_LINES = 200;

export const eachItemOnce = (lines: { skuId: string }[]): boolean =>
  new Set(lines.map(({ skuId }) => skuId)).size === lines.length;
export const EACH_ITEM_ONCE = 'Name each item once, with its total';
