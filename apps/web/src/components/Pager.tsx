import type { PagedList } from '../api/paged-list';
import { Button } from './Button';
import styles from './Pager.module.css';

interface PagerProps extends Pick<PagedList<unknown>, 'page' | 'pageCount' | 'total'> {
  /** What the pages are of, for screen readers: "lines". */
  label: string;
  onPage: (page: number) => void;
}

/** Goes under a table: `<Pager {...list} label="invoices" onPage={setPage} />`. */
export function Pager({ page, pageCount, total, label, onPage }: PagerProps) {
  if (pageCount === 1 && page === 1) return null;
  return (
    <nav className={styles.pager} aria-label={`Pages of ${label}`}>
      {/* An old link can point past the end. */}
      <Button disabled={page <= 1} onClick={() => onPage(Math.min(page - 1, pageCount))}>
        Previous
      </Button>
      <p className={styles.position} role="status">
        Page {page} of {pageCount}, {total} in all
      </p>
      <Button disabled={page >= pageCount} onClick={() => onPage(page + 1)}>
        Next
      </Button>
    </nav>
  );
}
