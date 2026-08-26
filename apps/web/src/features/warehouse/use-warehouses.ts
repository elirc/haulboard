import type { Page, Warehouse } from '@haulboard/contracts';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client';

export function useWarehouses() {
  return useQuery({
    queryKey: ['/api/warehouses'],
    queryFn: ({ signal }) =>
      api.get<Page<Warehouse>>('/api/warehouses', { query: { limit: 100 }, signal }),
    select: ({ items }) => [...items].sort((a, b) => a.code.localeCompare(b.code)),
  });
}

/** For a SelectField. */
export const warehouseOptions = (warehouses: readonly Warehouse[] = []) =>
  warehouses.map(({ id, code, name }) => ({ value: id, label: `${code} ${name}` }));
