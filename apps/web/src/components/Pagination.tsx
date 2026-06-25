import type { CursorList } from '../api/cursor-list';
import { errorMessage } from '../api/errors';
import { Button } from './Button';
import styles from './Pagination.module.css';

type PaginationProps = Pick<
  CursorList<unknown>,
  'items' | 'hasMore' | 'isLoadingMore' | 'loadMoreError' | 'loadMore'
>;

/** Goes under a table: `<Pagination {...list} />`, where `list` comes from `useCursorList`. */
export function Pagination({
  items,
  hasMore,
  isLoadingMore,
  loadMoreError,
  loadMore,
}: PaginationProps) {
  if (items.length === 0) return null;
  return (
    <div className={styles.pagination}>
      <p className={styles.count} role="status">
        {hasMore ? `First ${items.length} shown` : `All ${items.length} shown`}
      </p>
      {loadMoreError && (
        <p className={styles.error} role="alert">
          {errorMessage(loadMoreError)}
        </p>
      )}
      {hasMore && (
        <Button busy={isLoadingMore} onClick={loadMore}>
          Load more
        </Button>
      )}
    </div>
  );
}
