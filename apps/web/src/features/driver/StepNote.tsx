import { FormError } from '../../components';
import type { Step } from './driver-day';
import styles from './StopPage.module.css';

/** What became of a step that did not go through at once. */
export function StepNote({ step }: { step: Step }) {
  if (!step.isPaused) return <FormError error={step.error} />;
  return (
    <p className={styles.waiting} role="status">
      No connection. Haulboard sends this when the phone is back online, so keep it open. You can go
      on to the next stop.
    </p>
  );
}
