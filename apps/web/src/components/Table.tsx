import { useId, type ReactNode } from 'react';
import styles from './Table.module.css';

export interface Column<T> {
  header: string;
  cell: (row: T) => ReactNode;
  /** `end` for amounts, weights and counts, so that the digits line up. */
  align?: 'start' | 'end';
  /** Leave out on a phone. Use it for what people can also find on the detail page. */
  wideOnly?: boolean;
}

interface TableProps<T> {
  /** Names the table for screen readers. It is not visible. */
  caption: string;
  columns: readonly Column<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  /** Shown instead of the table when there are no rows. Usually an EmptyState. */
  empty: ReactNode;
}

/** The first column names the row. Put the link to the detail page there. */
export function Table<T>({ caption, columns, rows, rowKey, empty }: TableProps<T>) {
  const captionId = useId();
  if (rows.length === 0) return empty;

  return (
    <div className={styles.scroller} role="region" aria-labelledby={captionId} tabIndex={0}>
      <table className={styles.table}>
        <caption id={captionId} className="visually-hidden">
          {caption}
        </caption>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.header} scope="col" className={cellClass(column)}>
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)}>
              {columns.map((column, index) =>
                index === 0 ? (
                  <th key={column.header} scope="row" className={cellClass(column)}>
                    {column.cell(row)}
                  </th>
                ) : (
                  <td key={column.header} className={cellClass(column)}>
                    {column.cell(row)}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function cellClass({ align, wideOnly }: Pick<Column<never>, 'align' | 'wideOnly'>): string {
  return [align === 'end' && styles.end, wideOnly && styles.wideOnly].filter(Boolean).join(' ');
}
