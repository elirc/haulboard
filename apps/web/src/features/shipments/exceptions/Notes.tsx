import type { ExceptionDetail, ExceptionNoteInput } from '@haulboard/contracts';
import { useState, type FormEvent } from 'react';
import { api } from '../../../api/client';
import { fieldErrors } from '../../../api/errors';
import { Button, Card, DateTime, FormError, TextField } from '../../../components';
import styles from './exceptions.module.css';
import { useExceptionChange } from './use-exception';

/** What dispatchers found out, oldest first. Some answers come after the end. */
export function Notes({ exception: { id, notes } }: { exception: ExceptionDetail }) {
  const [text, setText] = useState('');
  const add = useExceptionChange(
    id,
    (path, input: ExceptionNoteInput) => api.post(`${path}/notes`, input),
    () => setText(''),
  );

  function submit(event: FormEvent) {
    event.preventDefault();
    add.mutate({ text });
  }

  return (
    <Card title="Notes">
      {notes.length > 0 && (
        <ol className={styles.notes}>
          {notes.map((note) => (
            <li key={note.id} className={styles.note}>
              <p>{note.text}</p>
              <p className={styles.author}>
                {note.author.name}, <DateTime value={note.createdAt} />
              </p>
            </li>
          ))}
        </ol>
      )}
      <form className={styles.form} onSubmit={submit}>
        <TextField
          label="New note"
          hint="Only our staff can read notes"
          maxLength={1000}
          required
          value={text}
          onChange={(event) => setText(event.target.value)}
          error={fieldErrors(add.error).text}
        />
        <Button type="submit" busy={add.isPending}>
          Add note
        </Button>
        <FormError error={add.error} />
      </form>
    </Card>
  );
}
