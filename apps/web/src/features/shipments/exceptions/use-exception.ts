import type { ExceptionDetail } from '@haulboard/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../../api/client';

const PATH = '/api/exceptions';

export function useException(id: string) {
  return useQuery({
    queryKey: [PATH, id],
    queryFn: ({ signal }) => api.get<ExceptionDetail>(`${PATH}/${id}`, { signal }),
  });
}

/** One change to an exception. The API answers every change with how it looks now. */
export function useExceptionChange<Input = void>(
  id: string,
  send: (path: string, input: Input) => Promise<ExceptionDetail>,
  onDone?: (exception: ExceptionDetail) => void,
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: Input) => send(`${PATH}/${id}`, input),
    onSuccess: (exception) => {
      client.setQueryData([PATH, id], exception);
      onDone?.(exception);
    },
    // After a refusal too: somebody else was probably faster.
    onSettled: () => {
      void client.invalidateQueries({ queryKey: [PATH] });
      void client.invalidateQueries({ queryKey: ['/api/shipments'] });
    },
  });
}
