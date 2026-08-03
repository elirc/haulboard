import { Injectable, type OnModuleInit } from '@nestjs/common';
import { DAY_MS, Housekeeping } from '../../../platform/housekeeping/housekeeping';
import { PrismaService } from '../../../platform/prisma/prisma.service';

/** The events are in `tracking_events` by then. The receipt is for questions about them. */
const KEEP_PROCESSED_MS = 30 * DAY_MS;

/** The only copy of events that we could not use yet, so there is more time for a fix. */
const KEEP_FAILED_MS = 90 * DAY_MS;

@Injectable()
export class ReceiptCleanup implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly housekeeping: Housekeeping,
  ) {}

  onModuleInit(): void {
    this.housekeeping.register({
      table: 'inbound_webhook_receipts',
      deleteBatch: (now, limit) => {
        const before = (ageMs: number) => new Date(now.getTime() - ageMs).toISOString();
        return this.deleteReceipts(before(KEEP_PROCESSED_MS), before(KEEP_FAILED_MS), limit);
      },
    });
  }

  /** One that is still pending stays, however old it is. */
  private deleteReceipts(processed: string, failed: string, limit: number): Promise<number> {
    return this.prisma.client.$executeRaw`
      WITH old AS MATERIALIZED (
        SELECT id FROM inbound_webhook_receipts
        WHERE (status = 'processed' AND received_at < ${processed}::timestamptz)
          OR (status = 'failed' AND received_at < ${failed}::timestamptz)
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      DELETE FROM inbound_webhook_receipts USING old
      WHERE inbound_webhook_receipts.id = old.id`;
  }
}
