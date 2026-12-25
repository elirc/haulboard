import type { QueryClient } from '@tanstack/react-query';

/**
 * After every step, also after a refusal. Goods that are counted, moved or picked change
 * several lists at once: the receipts, what stands on the dock, the stock and the movements.
 */
export const refreshStock = (client: QueryClient) =>
  void client.invalidateQueries({
    predicate: ({ queryKey: [path] }) =>
      typeof path === 'string' && /^\/api\/(receipts|skus|warehouses\/)/.test(path),
  });
