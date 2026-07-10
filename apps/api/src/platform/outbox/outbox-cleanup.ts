import { Injectable, type OnModuleInit } from '@nestjs/common';
import { DAY_MS, Housekeeping } from '../housekeeping/housekeeping';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Consumers get their own copy of an event, so the row has done its work once it is
 * published. We keep it for a week to be able to look into a problem.
 */
const KEEP_PUBLISHED_MS = 7 * DAY_MS;

/**
 * A marker is needed when the work was saved and the job comes again all the same: the
 * worker stopped in between, or the relay sent the event twice. The repeats that happen
 * by themselves come within hours.
 *
 * What is left is a person who starts a failed job again. Most of those did not save
 * anything, so they have no marker either. But a worker can stop right after saving, and
 * Redis can keep that job for longer than its 7 days. So look at failed jobs within the
 * month.
 */
const KEEP_PROCESSED_MS = 30 * DAY_MS;

/**
 * The rows are chosen in a CTE of their own, because PostgreSQL may run a subquery
 * with a LIMIT more than once and delete more than we asked for.
 */
@Injectable()
export class OutboxCleanup implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly housekeeping: Housekeeping,
  ) {}

  onModuleInit(): void {
    this.housekeeping.register({
      table: 'outbox_events',
      deleteBatch: (now, limit) => this.deletePublished(before(now, KEEP_PUBLISHED_MS), limit),
    });
    this.housekeeping.register({
      table: 'processed_events',
      deleteBatch: (now, limit) => this.deleteProcessed(before(now, KEEP_PROCESSED_MS), limit),
    });
  }

  /** An event that was never published has no `published_at`, so it stays, however old it is. */
  private deletePublished(cutoff: string, limit: number): Promise<number> {
    return this.prisma.client.$executeRaw`
      WITH old AS MATERIALIZED (
        SELECT id FROM outbox_events
        WHERE published_at < ${cutoff}::timestamptz
        ORDER BY id
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      DELETE FROM outbox_events USING old WHERE outbox_events.id = old.id`;
  }

  private deleteProcessed(cutoff: string, limit: number): Promise<number> {
    return this.prisma.client.$executeRaw`
      WITH old AS MATERIALIZED (
        SELECT consumer, event_id FROM processed_events
        WHERE processed_at < ${cutoff}::timestamptz
        ORDER BY processed_at
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      DELETE FROM processed_events USING old
      WHERE processed_events.consumer = old.consumer AND processed_events.event_id = old.event_id`;
  }
}

function before(now: Date, ageMs: number): string {
  return new Date(now.getTime() - ageMs).toISOString();
}
