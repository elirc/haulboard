import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { api } from '../api/client';
import { fieldErrors } from '../api/errors';
import { Button, FormError, TextField } from '../components';
import { EntryPage } from './EntryPage';
import { useSignOut } from './session';
import styles from './EntryPage.module.css';

const TITLE = 'Choose a password';
const MIN_LENGTH = 12;

/**
 * Where the link from an invitation or a reset leads. The token stands after `#`,
 * which browsers keep to themselves, so it never shows up in a server log.
 */
export function SetPasswordPage() {
  const token = new URLSearchParams(useLocation().hash.slice(1)).get('token');
  const navigate = useNavigate();
  const signOut = useSignOut();
  const [mismatch, setMismatch] = useState(false);
  const setPassword = useMutation({
    mutationFn: (input: { token: string; password: string }) =>
      api.post<void>('/api/auth/set-password', input),
  });

  if (!token) {
    return (
      <EntryPage title={TITLE}>
        <p>
          This link is not complete. Open it again from the message you got, or ask for a new one.
        </p>
      </EntryPage>
    );
  }
  if (setPassword.isSuccess) {
    return (
      <EntryPage title="Your password is set">
        <p>From now on, sign in with your email and this password.</p>
        <FormError error={signOut.error} />
        <Button
          variant="primary"
          busy={signOut.isPending}
          // Somebody else may be signed in on this device, such as the admin who made the
          // link. Without this, we would lead people into that person's account.
          onClick={() =>
            signOut.mutate(undefined, { onSuccess: () => navigate('/sign-in', { replace: true }) })
          }
        >
          Sign in
        </Button>
      </EntryPage>
    );
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = String(form.get('password'));
    const isSame = password === form.get('repeat');
    setMismatch(!isSame);
    if (isSame) setPassword.mutate({ token, password });
  };

  return (
    <EntryPage title={TITLE}>
      <form className={styles.form} onSubmit={submit}>
        <FormError error={setPassword.error} />
        <TextField
          label="New password"
          name="password"
          type="password"
          autoComplete="new-password"
          hint={`At least ${MIN_LENGTH} characters`}
          required
          minLength={MIN_LENGTH}
          maxLength={200}
          autoFocus
          error={fieldErrors(setPassword.error).password}
        />
        <TextField
          label="Repeat the password"
          name="repeat"
          type="password"
          autoComplete="new-password"
          required
          error={mismatch ? 'The two passwords are not the same' : undefined}
        />
        <Button type="submit" variant="primary" busy={setPassword.isPending}>
          Set password
        </Button>
      </form>
    </EntryPage>
  );
}
