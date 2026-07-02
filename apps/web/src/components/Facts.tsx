import type { ReactNode } from 'react';
import styles from './Facts.module.css';

/** Names and values, such as the details of a shipment. A missing value shows a dash. */
export function Facts({ items }: { items: Record<string, ReactNode> }) {
  return (
    <dl className={styles.facts}>
      {Object.entries(items).map(([name, value]) => (
        <div key={name}>
          <dt className={styles.name}>{name}</dt>
          <dd className={styles.value}>{value ?? '–'}</dd>
        </div>
      ))}
    </dl>
  );
}
