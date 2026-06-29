import { ForbiddenError } from '../http/errors';
import { seesAllAccounts, type AuthContext, type Caller } from './auth-context';

/**
 * Limits a query to the accounts the caller may see. Use it on every read and
 * write of a table with `customer_id`. See ADR 0002.
 *
 *     prisma.shipment.findFirst({ where: scopeToTenant(auth, { id }) })
 */
export function scopeToTenant<W extends object>(
  caller: Caller,
  where: W,
): W & { customerId?: string } {
  if (seesAllAccounts(caller)) return where;
  return { ...where, customerId: ownAccount(caller as AuthContext) };
}

/** The account that a new row belongs to. Staff and jobs have to name it, customers cannot choose. */
export function customerForWrite(caller: Caller, requested?: string | null): string {
  if (seesAllAccounts(caller)) {
    if (!requested) throw new ForbiddenError('Choose a customer account');
    return requested;
  }
  return ownAccount(caller as AuthContext);
}

function ownAccount(auth: AuthContext): string {
  if (!auth.customerId) throw new ForbiddenError();
  return auth.customerId;
}
