import type { Page } from '@haulboard/contracts';
import { useInfiniteQuery } from '@tanstack/react-query';
import { api, type RequestOptions } from './client';

export interface CursorList<T> {
  /** Everything loaded so far. */
  items: T[];
  /** True until the first page is here. */
  isPending: boolean;
  /** Set when the first page could not be loaded. */
  error: Error | null;
  retry: () => void;

  hasMore: boolean;
  isLoadingMore: boolean;
  /** Set when a later page could not be loaded. The items above it are still good. */
  loadMoreError: Error | null;
  loadMore: () => void;
}

/**
 * Loads a list that the API returns as `Page<T>`, one page at a time. A change of
 * path or filters starts again from the first page.
 *
 *     const shipments = useCursorList<ShipmentSummary>('/api/shipments', { status });
 *
 * The query key is `[path, filters]`, so after a write
 * `queryClient.invalidateQueries({ queryKey: ['/api/shipments'] })` reloads the list.
 */
export function useCursorList<T>(
  path: string,
  filters: NonNullable<RequestOptions['query']> = {},
): CursorList<T> {
  const query = useInfiniteQuery({
    queryKey: [path, filters],
    queryFn: ({ pageParam, signal }) =>
      api.get<Page<T>>(path, { query: { ...filters, cursor: pageParam }, signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
  });
  const { data, error, isFetchNextPageError } = query;

  return {
    items: data?.pages.flatMap((page) => page.items) ?? [],
    isPending: query.isPending,
    error: data ? null : error,
    retry: () => void query.refetch(),
    hasMore: query.hasNextPage,
    isLoadingMore: query.isFetchingNextPage,
    loadMoreError: isFetchNextPageError ? error : null,
    loadMore: () => void query.fetchNextPage(),
  };
}
