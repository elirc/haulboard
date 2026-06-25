import type { ReactNode } from 'react';
import { Link } from 'react-router';
import styles from './PageHeader.module.css';

interface PageHeaderProps {
  /** Also becomes the title of the browser tab. */
  title: string;
  /** The list that a detail page belongs to. */
  back?: { to: string; label: string };
  /** What people can do here. Put the most common action last, as `primary`. */
  actions?: ReactNode;
  /** A status badge or a short line about the page. */
  children?: ReactNode;
}

/** The first thing on every page. */
export function PageHeader({ title, back, actions, children }: PageHeaderProps) {
  return (
    <header className={styles.header}>
      <title>{`${title} · Haulboard`}</title>
      <div className={styles.text}>
        {back && (
          <Link className={styles.back} to={back.to}>
            {back.label}
          </Link>
        )}
        <h1 className={styles.title}>{title}</h1>
        {children && <div className={styles.about}>{children}</div>}
      </div>
      {actions && <div className={styles.actions}>{actions}</div>}
    </header>
  );
}
