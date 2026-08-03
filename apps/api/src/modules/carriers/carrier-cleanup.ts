import { Injectable, type OnModuleInit } from '@nestjs/common';
import { DAY_MS, Housekeeping } from '../../platform/housekeeping/housekeeping';
import { PrismaService } from '../../platform/prisma/prisma.service';

/** Long enough to compare a bad week with the one before it. */
const KEEP_CALLS_MS = 30 * DAY_MS;

@Injectable()
export class CarrierCleanup implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly housekeeping: Housekeeping,
  ) {}

  onModuleInit(): void {
    this.housekeeping.register({
      table: 'carrier_calls',
      deleteBatch: (now, limit) =>
        this.deleteCalls(new Date(now.getTime() - KEEP_CALLS_MS).toISOString(), limit),
    });
  }

  private deleteCalls(cutoff: string, limit: number): Promise<number> {
    return this.prisma.client.$executeRaw`
      WITH old AS MATERIALIZED (
        SELECT id FROM carrier_calls
        WHERE started_at < ${cutoff}::timestamptz
        ORDER BY id
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      DELETE FROM carrier_calls USING old WHERE carrier_calls.id = old.id`;
  }
}
