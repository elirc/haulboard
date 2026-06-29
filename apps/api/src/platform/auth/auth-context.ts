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

/** Work without a person behind it: jobs, consumers, carrier events. See ADR 0002. */
export interface SystemContext {
  kind: 'system';
  /** Which part of the system, for the audit log: "billing", "tracking". */
  actorId: string;
}

export type Caller = AuthContext | SystemContext;

export function systemContext(name: string): SystemContext {
  return { kind: 'system', actorId: name };
}

/** Staff and the system itself see every customer account. */
export function seesAllAccounts(caller: Caller): boolean {
  return caller.kind === 'system' || STAFF_ROLES.includes(caller.role);
}
