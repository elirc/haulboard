import { STAFF_ROLES, type Role } from '@haulboard/contracts';

/** Who is calling, and which customer accounts they may see. */
export interface AuthContext {
  kind: 'user' | 'api_key';
  /** User id or API key id. */
  actorId: string;
  role: Role;
  /** The caller's own account. Null for staff and drivers. */
  customerId: string | null;
  ip?: string | null;
}

export function isStaff(auth: AuthContext): boolean {
  return STAFF_ROLES.includes(auth.role);
}
