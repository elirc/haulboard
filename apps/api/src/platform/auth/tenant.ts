import { ForbiddenError } from '../http/errors';
import { isStaff, type AuthContext } from './auth-context';

/**
 * Limits a query to the accounts the caller may see. Use it on every read and
 * write of a table with `customer_id`. See ADR 0002.
 *
 *     prisma.shipment.findFirst({ where: scopeToTenant(auth, { id }) })
 */
export function scopeToTenant<W extends object>(
  auth: AuthContext,
  where: W,
): W & { customerId?: string } {
  if (isStaff(auth)) return where;
  if (!auth.customerId) throw new ForbiddenError();
  return { ...where, customerId: auth.customerId };
}

/** The account that a new row belongs to. Staff have to name it, customers cannot choose. */
export function customerForWrite(auth: AuthContext, requested?: string | null): string {
  if (isStaff(auth)) {
    if (!requested) throw new ForbiddenError('Choose a customer account');
    return requested;
  }
  if (!auth.customerId) throw new ForbiddenError();
  return auth.customerId;
}
