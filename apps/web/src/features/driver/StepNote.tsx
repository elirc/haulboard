import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { FormError } from '../../components';
import type { Step } from './driver-day';
import styles from './StepNote.module.css';

/** What became of a step that did not go through at once. */
export function StepNote({ step }: { step: Step }) {
  if (!step.isWaiting) return <FormError error={step.error} />;
  return (
    <WaitingNote>
      {/* After an arrival, the driver goes on right here. */}
      {step.name !== 'arrive' && <Link to="/route">Go on with your route</Link>}
    </WaitingNote>
  );
}

export function WaitingNote({ children }: { children?: ReactNode }) {
  return (
    <div className={styles.waiting} role="status">
      <p>
        Not sent yet, because there is no good connection. Haulboard keeps trying by itself, so do
        not close it.
      </p>
      {children}
    </div>
  );
}
