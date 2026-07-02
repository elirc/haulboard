import type { ReactNode } from 'react';
import { Button } from './Button';
import styles from './FilterBar.module.css';

interface FilterBarProps {
  /** From `useUrlFilters`. */
  filters: { apply: () => void; clear: () => void };
  /** The fields. Text and dates apply with Enter or the button, a choice can apply at once. */
  children: ReactNode;
}

/** The filters above a list. */
export function FilterBar({ filters, children }: FilterBarProps) {
  return (
    <form
      className={styles.bar}
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        filters.apply();
      }}
    >
      {children}
      <div className={styles.buttons}>
        <Button type="submit">Search</Button>
        <Button variant="quiet" onClick={filters.clear}>
          Clear filters
        </Button>
      </div>
    </form>
  );
}
