import type { Bin, BinKind, CustomerRef, Page, Sku, SkuRef } from '@haulboard/contracts';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client';

/** Nothing has the code that somebody typed or scanned. The message goes next to the field. */
export class UnknownCodeError extends Error {
  override readonly name = 'UnknownCodeError';
}

/** For the few docks and packing tables. Shelves are found by their code, with `findShelf`. */
export function useBins(warehouseId: string, kind: Exclude<BinKind, 'storage'>) {
  const path = `/api/warehouses/${warehouseId}/bins`;
  return useQuery({
    queryKey: [path, { kind }],
    queryFn: ({ signal }) => api.get<Page<Bin>>(path, { query: { kind, limit: 100 }, signal }),
    select: ({ items }) => [...items].sort((a, b) => a.code.localeCompare(b.code)),
  });
}

export async function findShelf(warehouseId: string, code: string): Promise<Bin> {
  const { items } = await api.get<Page<Bin>>(`/api/warehouses/${warehouseId}/bins`, {
    query: { kind: 'storage', code },
  });
  if (!items[0]) throw new UnknownCodeError(`There is no shelf ${code} in this warehouse`);
  return items[0];
}

export async function findSku(customer: CustomerRef, code: string): Promise<SkuRef> {
  const find = (query: { code: string } | { q: string; limit: number }) =>
    api.get<Page<Sku>>('/api/skus', { query: { customerId: customer.id, ...query } });
  const { items } = await find({ code });
  // Codes that differ only in upper and lower case are possible, though nobody should.
  const found = items.find((sku) => sku.code === code) ?? items[0];
  if (found) return found;

  const similar = (await find({ q: code, limit: 3 })).items.map((sku) => sku.code);
  const hint = similar.length > 0 ? `. Did you mean ${similar.join(' or ')}?` : '';
  throw new UnknownCodeError(`${customer.name} has no item ${code}${hint}`);
}
