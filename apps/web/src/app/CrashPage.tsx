import { useEffect } from 'react';
import { useRouteError } from 'react-router';
import { Button, EmptyState } from '../components';

/** A page threw while rendering, or its code could not be loaded, as happens after a release. */
export function CrashPage() {
  const error = useRouteError();
  useEffect(() => console.error(error), [error]);
  return (
    <EmptyState
      title="This page stopped working"
      action={<Button onClick={() => window.location.reload()}>Reload the page</Button>}
    >
      Reloading usually helps. If it does not, tell the team what you were doing.
    </EmptyState>
  );
}
