import type { ReceiptDetail } from '@haulboard/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/client';
import { refreshStock } from './refresh-stock';

/** Every step of a receipt answers with the whole receipt, so the page shows it at once. */
export function useReceiptStep<T>(receiptId: string, send: (input: T) => Promise<ReceiptDetail>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSuccess: (receipt) => client.setQueryData(['/api/receipts', receiptId], receipt),
    onSettled: () => refreshStock(client),
  });
}

export const postStep = (receiptId: string, step: string, input?: object) =>
  api.post<ReceiptDetail>(`/api/receipts/${receiptId}/${step}`, input);
