import { errorMessage } from '../api/errors';
import styles from './FormError.module.css';

/** Why the API refused a form. Goes at the top of it, and shows nothing while all is well. */
export function FormError({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <p className={styles.error} role="alert">
      {errorMessage(error)}
    </p>
  );
}
