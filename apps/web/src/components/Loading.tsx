import styles from './Loading.module.css';

/** For the first load of a page or a card. It stays invisible for a moment, so fast answers do not flicker. */
export function Loading({ label = 'Loading' }: { label?: string }) {
  return (
    <p className={styles.loading} role="status">
      {label}…
    </p>
  );
}
