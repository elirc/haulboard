import type { Tx } from '../../platform/prisma/prisma.service';

/**
 * A plan is about more than one route: a leg is on one of them, and a vehicle has one
 * driver on a day. So stops and assignments change one at a time, everywhere, until the
 * transaction ends. The changes are short, and only dispatchers make them.
 *
 * Take it before you lock a route. The constraints in the database still have the last
 * word, for code that forgets to come here.
 */
export async function lockPlanning(tx: Tx): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('fleet.planning'))`;
}
