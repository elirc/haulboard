import { Button, useToast } from '../components';
import { useSignOut } from '../session/session';

export function SignOutButton() {
  const signOut = useSignOut();
  const toast = useToast();
  return (
    <Button
      busy={signOut.isPending}
      onClick={() =>
        signOut.mutate(undefined, {
          onError: () => toast('You are still signed in. Try to sign out again.', 'error'),
        })
      }
    >
      Sign out
    </Button>
  );
}
