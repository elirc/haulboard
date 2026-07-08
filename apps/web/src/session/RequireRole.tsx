import type { Role } from '@haulboard/contracts';
import { Outlet } from 'react-router';
import { ButtonLink, EmptyState, PageHeader } from '../components';
import { useCurrentUser } from './session';

interface Access {
  roles: readonly Role[];
  /** Only for these roles, and not for admins. */
  personal?: boolean;
}

/** Admins may open everything that is not personal, as in the API. */
export function mayOpen(role: Role, { roles, personal = false }: Access): boolean {
  return roles.includes(role) || (role === 'admin' && !personal);
}

/**
 * Explains the refusal before the API has to. The API checks every request on its
 * own; this is for the person, not for security.
 */
export function RequireRole(access: Access) {
  const { role } = useCurrentUser();
  if (mayOpen(role, access)) return <Outlet />;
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
