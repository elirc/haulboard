import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, type Location } from 'react-router';
import { fieldErrors } from '../api/errors';
import { Button, FormError, TextField } from '../components';
import { EntryPage } from './EntryPage';
import { useSession, useSignIn, type Session } from './session';
import styles from './EntryPage.module.css';

/** What RequireSession passes along with the redirect. */
export interface SignInState {
  /** Where to go back to. */
  from?: Location;
  ended?: SignedOut['ended'];
  /** Whose page `from` was, when a session ended there. */
  lastUserId?: SignedOut['lastUserId'];
}
type SignedOut = Extract<Session, { user: null }>;

export function SignInPage() {
  const session = useSession();
  const { from, ended, lastUserId } = (useLocation().state ?? {}) as SignInState;
  const signIn = useSignIn();
  const [missing, setMissing] = useState<{ email?: string; password?: string }>({});

  const user = session.data?.user;
  if (user) {
    // On a shared device, the next person should not land on a page of the last one.
    const isTheirPage = !lastUserId || lastUserId === user.id;
    return <Navigate to={(isTheirPage && from) || '/'} replace />;
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email')).trim();
    const password = String(form.get('password'));
    setMissing({
      email: email ? undefined : 'Enter your email',
      password: password ? undefined : 'Enter your password',
    });
    if (email && password) return signIn.mutate({ email, password });

    signIn.reset();
    const firstMissing = event.currentTarget.elements.namedItem(email ? 'password' : 'email');
    (firstMissing as HTMLInputElement).focus();
  }

  const refused = fieldErrors(signIn.error);

  return (
    <EntryPage title="Sign in">
      <form className={styles.form} onSubmit={submit} noValidate>
        {ended === 'expired' && (
          <p className={styles.note}>Your session has ended. Sign in to go back to your page.</p>
        )}
        {ended === 'signed-out' && <p className={styles.note}>You are signed out.</p>}
        <FormError error={signIn.error} />
        <TextField
          label="Email"
          name="email"
          type="email"
          autoComplete="username"
          autoFocus
          error={missing.email ?? refused.email}
        />
        <TextField
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          error={missing.password ?? refused.password}
        />
        <Button type="submit" variant="primary" busy={signIn.isPending}>
          Sign in
        </Button>
      </form>
    </EntryPage>
  );
}
