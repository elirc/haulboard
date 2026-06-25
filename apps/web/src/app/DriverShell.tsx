import { Link } from 'react-router';
import { Main, SkipLink } from './Main';
import { SignOutButton } from './SignOutButton';
import styles from './DriverShell.module.css';

/** One column for a phone, with larger text and controls and no side navigation. */
export function DriverShell() {
  return (
    <div className={styles.layout}>
      <SkipLink />
      <header className={styles.bar}>
        <Link className={styles.brand} to="/">
          Haulboard
        </Link>
        <SignOutButton />
      </header>
      <Main className={styles.main} />
    </div>
  );
}
