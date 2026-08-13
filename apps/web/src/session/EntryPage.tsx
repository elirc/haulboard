import type { ReactNode } from 'react';
import styles from './EntryPage.module.css';

/** The frame of the pages that work without a login, such as signing in. */
export function EntryPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className={styles.page}>
      <title>{`${title} · Haulboard`}</title>
      <div className={styles.box}>
        <p className={styles.brand}>Haulboard</p>
        <h1 className={styles.title}>{title}</h1>
        {children}
      </div>
    </main>
  );
}
