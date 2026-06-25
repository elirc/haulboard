import styles from './Badge.module.css';

export type BadgeTone = 'neutral' | 'active' | 'good' | 'warn' | 'bad' | 'muted';

/**
 * One or two words about the state of something. `active` is moving, `good` is done,
 * `warn` needs attention soon, `bad` needs a person now, `muted` no longer matters.
 */
export function Badge({ tone = 'neutral', children }: { tone?: BadgeTone; children: string }) {
  return <span className={`${styles.badge} ${styles[tone]}`}>{children}</span>;
}
