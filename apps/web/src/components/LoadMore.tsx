import type { CursorList } from '../api/cursor-list';
import { errorMessage } from '../api/errors';
import { Button } from './Button';
import styles from './LoadMore.module.css';

type LoadMoreProps = Pick<
  CursorList<unknown>,
  'items' | 'hasMore' | 'isLoadingMore' | 'loadMoreError' | 'loadMore'
>;

/** Goes under a table: `<LoadMore {...list} />`, where `list` comes from `useCursorList`. */
export function LoadMore({
  items,
  hasMore,
  isLoadingMore,
  loadMoreError,
  loadMore,
}: LoadMoreProps) {
  if (items.length === 0) return null;
  return (
    <div className={styles.row}>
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
