import { Prisma } from '@haulboard/db';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { DAY_MS, Housekeeping } from '../../platform/housekeeping/housekeeping';
import { PrismaService } from '../../platform/prisma/prisma.service';

/**
 * Long enough to look into a problem. The last try comes within three days, however much
 * time a receiver asks for, so what is still queued by then belongs to a webhook that is off.
 */
const KEEP_DELIVERIES_MS = 30 * DAY_MS;

const KEEP_DEAD_LETTERS_MS = 90 * DAY_MS;

@Injectable()
export class WebhookCleanup implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly housekeeping: Housekeeping,
  ) {}

  onModuleInit(): void {
    this.register('webhook_deliveries', Prisma.sql`webhook_deliveries`, KEEP_DELIVERIES_MS);
    this.register('webhook_dead_letters', Prisma.sql`webhook_dead_letters`, KEEP_DEAD_LETTERS_MS);
  }

  private register(name: string, table: Prisma.Sql, keepMs: number): void {
    this.housekeeping.register({
      table: name,
      deleteBatch: (now, limit) => this.deleteOld(table, new Date(now.getTime() - keepMs), limit),
    });
  }

  private deleteOld(table: Prisma.Sql, cutoff: Date, limit: number): Promise<number> {
    return this.prisma.client.$executeRaw`
      WITH old AS MATERIALIZED (
        SELECT id FROM ${table}
        WHERE created_at < ${cutoff.toISOString()}::timestamptz
        ORDER BY created_at
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      DELETE FROM ${table} USING old WHERE ${table}.id = old.id`;
  }
}
