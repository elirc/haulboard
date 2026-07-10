import { errorMessage } from '../api/errors';
import { RequestError } from '../api/client';
import { Button } from './Button';
import styles from './Message.module.css';

interface ErrorStateProps {
  error: unknown;
  /** Offers "Try again", unless the API refused the request and would do so again. */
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
      {onRetry && canPass(error) && <Button onClick={() => onRetry()}>Try again</Button>}
    </div>
  );
}

/** False for what stays wrong: not found, not allowed, not valid. */
function canPass(error: unknown): boolean {
  const status = error instanceof RequestError ? error.status : null;
  return status === null || status >= 500 || status === 429;
}
