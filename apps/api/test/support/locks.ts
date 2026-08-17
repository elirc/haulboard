import type { PrismaClient } from '@haulboard/db';

/**
 * Waits until another connection waits for a lock that `pid` holds. Asks PostgreSQL who is
 * blocked, so the test does not depend on a sleep.
 */
export async function untilSomeoneWaitsFor(prisma: PrismaClient, pid: number): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const waiting = await prisma.$queryRaw<unknown[]>`
      SELECT pid FROM pg_stat_activity WHERE ${pid}::int = ANY (pg_blocking_pids(pid))`;
    if (waiting.length > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('Nobody waited for the lock');
}
