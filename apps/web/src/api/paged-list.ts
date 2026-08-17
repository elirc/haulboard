import type { OffsetPage } from '@haulboard/contracts';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api, type RequestOptions } from './client';

export interface PagedList<T> {
  /** One page of the list. */
  items: T[];
  page: number;
  pageCount: number;
  /** On all pages together. */
  total: number;
  /** True until the first page is here. */
  isPending: boolean;
  error: Error | null;
  retry: () => void;
}

interface PagedListOptions<T> {
  /** When to look again, in milliseconds. `loads` is how often this page was loaded so far. */
  pollEvery?: (items: T[], loads: number) => number | false;
}

/**
 * Loads one page of a list that the API returns as `OffsetPage<T>`. Use it with `Pager`. The
 * old page stays until the new one is here.
 *
 *     const invoices = usePagedList<InvoiceView>('/api/invoices', { status, page });
 */
export function usePagedList<T>(
  path: string,
  query: NonNullable<RequestOptions['query']> = {},
  { pollEvery }: PagedListOptions<T> = {},
): PagedList<T> {
  const { data, isPending, error, refetch } = useQuery({
    queryKey: [path, query],
    queryFn: ({ signal }) => api.get<OffsetPage<T>>(path, { query, signal }),
    placeholderData: keepPreviousData,
    refetchInterval: ({ state }) =>
      state.data && pollEvery ? pollEvery(state.data.items, state.dataUpdateCount) : false,
  });
  return {
    items: data?.items ?? [],
    page: data?.page ?? 1,
    pageCount: data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1,
    total: data?.total ?? 0,
    isPending,
    error: data ? null : error,
    retry: () => void refetch(),
  };
}
