import type { Role } from '@haulboard/contracts';
import { Outlet } from 'react-router';
import { ButtonLink, EmptyState, PageHeader } from '../components';
import { useCurrentUser } from './session';

/** Admins may open everything, as in the API. */
export function hasRole(role: Role, allowed: readonly Role[]): boolean {
  return role === 'admin' || allowed.includes(role);
}

/**
 * Explains the refusal before the API has to. The API checks every request on its
 * own; this is for the person, not for security.
 */
export function RequireRole({ roles }: { roles: readonly Role[] }) {
  const { role } = useCurrentUser();
  if (hasRole(role, roles)) return <Outlet />;
  return (
    <>
      <PageHeader title="Not available to you" />
      <EmptyState
        title="Your role cannot open this page"
        action={<ButtonLink to="/">Go to Home</ButtonLink>}
      >
        Ask an administrator if you need it for your work.
      </EmptyState>
    </>
  );
}
