import type { OrderDetail } from '@haulboard/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/client';
import { useToast } from '../../components';
import { refreshStock } from './refresh-stock';

const DONE = {
  pack: 'is packed',
  shipment: 'has a new shipment',
  dispatch: 'is dispatched',
};

/**
 * `POST /api/orders/:id/<step>`. Each step answers with the whole order. When an answer gets
 * lost, the order that is loaded afterwards shows whether the step was done.
 */
export function useOrderStep<T = void>(orderId: string, step: keyof typeof DONE) {
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (input: T) => api.post<OrderDetail>(`/api/orders/${orderId}/${step}`, input),
    onSuccess: (order) => {
      client.setQueryData(['/api/orders', orderId], order);
      toast(`${order.reference} ${DONE[step]}`);
    },
    onSettled: () => refreshStock(client),
  });
}
