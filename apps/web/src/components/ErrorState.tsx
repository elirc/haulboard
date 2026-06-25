import { errorMessage } from '../api/errors';
import { RequestError } from '../api/client';
import { Button } from './Button';
import styles from './Message.module.css';

interface ErrorStateProps {
  error: unknown;
  /** Offers "Try again". Leave it out when trying again cannot help. */
  onRetry?: () => unknown;
}

/** Something could not be loaded, or a write failed. Shows the id that finds it in the logs. */
export function ErrorState({ error, onRetry }: ErrorStateProps) {
  const requestId = error instanceof RequestError ? error.requestId : null;
  return (
    <div className={`${styles.message} ${styles.failed}`} role="alert">
      <p className={styles.title}>{errorMessage(error)}</p>
      {requestId && (
        <p className={styles.text}>
          If you ask for help, mention <code>{requestId}</code>.
        </p>
      )}
      {onRetry && <Button onClick={() => onRetry()}>Try again</Button>}
    </div>
  );
}
