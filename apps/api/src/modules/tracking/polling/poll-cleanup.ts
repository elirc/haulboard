import { Injectable, type OnModuleInit } from '@nestjs/common';
import { DAY_MS, Housekeeping } from '../../../platform/housekeeping/housekeeping';
import { PrismaService } from '../../../platform/prisma/prisma.service';

/**
 * A leg on its way gets a new time every few minutes. An old one belongs to a leg that we no
 * longer ask about. If that is wrong, the next poll asks for all of its events once more.
 */
const KEEP_POLLS_MS = 3 * DAY_MS;

@Injectable()
export class PollCleanup implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly housekeeping: Housekeeping,
  ) {}

  onModuleInit(): void {
    this.housekeeping.register({
      table: 'tracking_polls',
      deleteBatch: (now, limit) =>
        this.deletePolls(new Date(now.getTime() - KEEP_POLLS_MS).toISOString(), limit),
    });
  }

  private deletePolls(cutoff: string, limit: number): Promise<number> {
    return this.prisma.client.$executeRaw`
      WITH old AS MATERIALIZED (
        SELECT leg_id FROM tracking_polls
        WHERE polled_at < ${cutoff}::timestamptz
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      DELETE FROM tracking_polls USING old WHERE tracking_polls.leg_id = old.leg_id`;
  }
}
