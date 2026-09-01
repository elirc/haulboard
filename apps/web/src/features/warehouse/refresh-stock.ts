import type { QueryClient } from '@tanstack/react-query';

/**
 * After every step, also after a refusal. Goods that are counted, moved or picked change
 * several lists at once, such as what stands on the dock, the stock and the movements. Packing
 * even makes a shipment.
 */
export const refreshStock = (client: QueryClient) =>
  void client.invalidateQueries({
    predicate: ({ queryKey: [path] }) =>
      typeof path === 'string' &&
      /^\/api\/(orders|receipts|shipments|skus|warehouses\/)/.test(path),
  });
