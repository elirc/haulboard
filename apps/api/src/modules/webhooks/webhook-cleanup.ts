import { Injectable, type OnModuleInit } from '@nestjs/common';
import { DAY_MS, Housekeeping } from '../../platform/housekeeping/housekeeping';
import { PrismaService } from '../../platform/prisma/prisma.service';

/**
 * Long enough to look into a problem. The last try comes within three days, however much
 * time a receiver asks for, so what is still queued by then belongs to a webhook that is off.
 */
const KEEP_MS = 30 * DAY_MS;

@Injectable()
export class WebhookCleanup implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly housekeeping: Housekeeping,
  ) {}

  onModuleInit(): void {
    this.housekeeping.register({
      table: 'webhook_deliveries',
      deleteBatch: (now, limit) => this.deleteOld(new Date(now.getTime() - KEEP_MS), limit),
    });
  }

  private deleteOld(cutoff: Date, limit: number): Promise<number> {
    return this.prisma.client.$executeRaw`
      WITH old AS MATERIALIZED (
        SELECT id FROM webhook_deliveries
        WHERE created_at < ${cutoff.toISOString()}::timestamptz
        ORDER BY created_at
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      DELETE FROM webhook_deliveries USING old WHERE webhook_deliveries.id = old.id`;
  }
}
