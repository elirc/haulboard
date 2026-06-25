import type { ComponentProps } from 'react';
import { Link } from 'react-router';
import styles from './Button.module.css';

type Variant = 'primary' | 'secondary' | 'danger' | 'quiet';

interface ButtonProps extends Omit<ComponentProps<'button'>, 'className'> {
  /** One `primary` per page or dialog. `danger` is for what cannot be undone. */
  variant?: Variant;
  /** Work is under way: the button stays in place, keeps the focus and ignores clicks. */
  busy?: boolean;
}

export function Button({
  variant = 'secondary',
  busy = false,
  type = 'button',
  onClick,
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      className={`${styles.button} ${styles[variant]}`}
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      onClick={busy ? (event) => event.preventDefault() : onClick}
    />
  );
}

interface ButtonLinkProps extends Omit<ComponentProps<typeof Link>, 'className'> {
  variant?: Variant;
}

/** Looks like a button and goes to another page. */
export function ButtonLink({ variant = 'secondary', ...rest }: ButtonLinkProps) {
  return <Link {...rest} className={`${styles.button} ${styles[variant]}`} />;
}
