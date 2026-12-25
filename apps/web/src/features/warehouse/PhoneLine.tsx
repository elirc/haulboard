import type { ReactNode } from 'react';
import styles from './PhoneLine.module.css';

/** A second line in the first column of a table, for what a phone has no column for. */
export function PhoneLine({ children }: { children: ReactNode }) {
  return <span className={styles.line}>{children}</span>;
}
