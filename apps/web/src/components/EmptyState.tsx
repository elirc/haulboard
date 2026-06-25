import type { ReactNode } from 'react';
import styles from './Message.module.css';

interface EmptyStateProps {
  /** What is not here, such as "No shipments match these filters". */
  title: string;
  /** Why, or what to do next. */
  children?: ReactNode;
  /** The button or link that gets people out of here. */
  action?: ReactNode;
}

/** A list without rows, or a page without anything to show. */
export function EmptyState({ title, children, action }: EmptyStateProps) {
  return (
    <div className={styles.message}>
      <p className={styles.title}>{title}</p>
      {children && <p className={styles.text}>{children}</p>}
      {action}
    </div>
  );
}
