import { Navigate, Outlet, useLocation } from 'react-router';
import { ErrorState, Loading } from '../components';
import type { SignInState } from './SignInPage';
import { useSession } from './session';

/** Everything below this route needs a signed-in user. */
export function RequireSession() {
  const session = useSession();
  const location = useLocation();

  if (session.data?.user) return <Outlet key={session.data.user.id} />;
  if (session.isPending) return <Loading />;
  if (!session.data) return <ErrorState error={session.error} onRetry={() => session.refetch()} />;

  const { ended, lastUserId } = session.data;
  const from = ended === 'signed-out' ? undefined : location;
  const state: SignInState = { ended, lastUserId, from };
  return <Navigate to="/sign-in" replace state={state} />;
}
