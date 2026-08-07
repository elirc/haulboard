import type { DriverStop } from '@haulboard/contracts';
import { useId, useState, type FormEvent } from 'react';
import { fieldErrors } from '../../api/errors';
import { Button, Dialog, SelectField, TextField } from '../../components';
import type { Step } from './driver-day';
import { StepNote } from './StepNote';
import styles from './StopPage.module.css';

/** The customer reads these word for word. */
const REASONS: Record<DriverStop['kind'], string[]> = {
  pickup: ['The goods were not ready', 'Nobody was there to hand over the goods'],
  delivery: [
    'Nobody was there to take the goods',
    'The recipient did not want the goods',
    'We could not find the address',
    'The goods were damaged on the way',
  ],
};
const OTHER = 'other';

interface FailDialogProps {
  stop: DriverStop;
  step: Step;
  onDone: () => void;
  onClose: () => void;
}

export function FailDialog({ stop, step, onDone, onClose }: FailDialogProps) {
  const formId = useId();
  const [choice, setChoice] = useState('');
  const isPickup = stop.kind === 'pickup';

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const own = String(new FormData(event.currentTarget).get('reason')).trim();
    step.start({ reason: choice === OTHER ? own : choice }, onDone);
  }

  return (
    <Dialog
      title={isPickup ? 'Could not pick up?' : 'Could not deliver?'}
      description="The customer reads the reason, and you cannot undo this."
      closeLabel="Back"
      // Without a connection this can take long, so let people out of here.
      busy={step.isPending && !step.isWaiting}
      onClose={onClose}
      action={
        <Button type="submit" form={formId} variant="danger" busy={step.isPending}>
          Close this stop
        </Button>
      }
    >
      <StepNote step={step} />
      <form id={formId} className={styles.form} onSubmit={submit}>
        <SelectField
          label="What happened?"
          required
          placeholder="Choose a reason"
          options={[
            ...REASONS[stop.kind].map((reason) => ({ value: reason, label: reason })),
            { value: OTHER, label: 'Something else' },
          ]}
          value={choice}
          onChange={(event) => setChoice(event.target.value)}
        />
        {choice === OTHER && (
          <TextField
            label="Reason"
            name="reason"
            hint="In a sentence that the customer understands"
            required
            minLength={3}
            maxLength={300}
            error={fieldErrors(step.error).reason}
          />
        )}
      </form>
    </Dialog>
  );
}
