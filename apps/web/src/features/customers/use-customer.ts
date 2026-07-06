import type { CustomerView } from '@haulboard/contracts';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client';

export function useCustomer(id: string) {
  return useQuery({
    queryKey: ['/api/customers', id],
    queryFn: ({ signal }) => api.get<CustomerView>(`/api/customers/${id}`, { signal }),
  });
}
