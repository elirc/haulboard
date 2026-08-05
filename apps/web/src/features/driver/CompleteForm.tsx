import type { DriverStop } from '@haulboard/contracts';
import { useState, type FormEvent } from 'react';
import { fieldErrors } from '../../api/errors';
import { Button, Field, TextField } from '../../components';
import type { Step } from './driver-day';
import { SignaturePad } from './SignaturePad';
import { StepNote } from './StepNote';
import styles from './StopPage.module.css';

interface CompleteFormProps {
  stop: DriverStop;
  step: Step;
  onDone: () => void;
}

/** Who took the goods, with a photo, a signature or both. What was typed stays after an error. */
export function CompleteForm({ stop, step, onDone }: CompleteFormProps) {
  const [photo, setPhoto] = useState<File | null>(null);
  const [signature, setSignature] = useState<Blob | null>(null);
  const [tried, setTried] = useState(false);
  const errors = fieldErrors(step.error);
  const hasProof = Boolean(photo ?? signature);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTried(true);
    if (!hasProof) return;
    const recipientName = String(new FormData(event.currentTarget).get('recipientName')).trim();
    step.start({ recipientName, photo, signature }, onDone);
  }

  return (
    <form className={styles.form} onSubmit={submit}>
      <TextField
        label="Who takes the goods?"
        name="recipientName"
        hint={`Not always ${stop.address.name}`}
        required
        maxLength={120}
        autoComplete="off"
        error={errors.recipientName}
      />
      <Field
        label="Photo"
        hint="The goods at the door, with the label in view"
        error={errors.photo ?? (tried && !hasProof ? 'Add a photo or a signature' : undefined)}
      >
        {(control) => (
          <input
            {...control}
            className={`${control.className} ${styles.file}`}
            type="file"
            // On a phone this opens the camera at once.
            accept="image/jpeg,image/png"
            capture="environment"
            onChange={(event) => setPhoto(event.target.files?.[0] ?? null)}
          />
        )}
      </Field>
      <SignaturePad onChange={setSignature} />
      <StepNote step={step} />
      <Button type="submit" variant="primary" busy={step.isPending}>
        Complete delivery
      </Button>
    </form>
  );
}
