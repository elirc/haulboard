import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, type Location } from 'react-router';
import { errorMessage, fieldErrors } from '../api/errors';
import { Button, TextField } from '../components';
import { useSession, useSignIn, type Session } from './session';
import styles from './SignInPage.module.css';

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
  const hasFieldError = Object.keys(refused).length > 0;

  return (
    <main className={styles.page}>
      <title>Sign in · Haulboard</title>
      <form className={styles.form} onSubmit={submit} noValidate>
        <p className={styles.brand}>Haulboard</p>
        <h1 className={styles.title}>Sign in</h1>
        {ended === 'expired' && (
          <p className={styles.note}>Your session has ended. Sign in to go back to your page.</p>
        )}
        {ended === 'signed-out' && <p className={styles.note}>You are signed out.</p>}
        {signIn.isError && !hasFieldError && (
          <p className={styles.error} role="alert">
            {errorMessage(signIn.error)}
          </p>
        )}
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
    </main>
  );
}
