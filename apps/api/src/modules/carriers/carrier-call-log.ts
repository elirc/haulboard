import type { CarrierCallOutcome } from '@haulboard/db';
import { Injectable, Logger } from '@nestjs/common';
import { correlationId } from '../../platform/http/correlation';
import { PrismaService } from '../../platform/prisma/prisma.service';

export type CallOutcome = CarrierCallOutcome;

/** Nothing here may identify a customer or contain a login. Keep it that way. */
export interface CallRecord {
  carrierId: string;
  operation: string;
  attempt: number;
  outcome: CallOutcome;
  httpStatus: number | null;
  startedAt: Date;
  durationMs: number;
}

/** One row in `carrier_calls` for every request we sent, retries included. */
@Injectable()
export class CarrierCallLog {
  private readonly logger = new Logger(CarrierCallLog.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Never throws: a label that was bought must not get lost because of its log line. */
  async record(call: CallRecord): Promise<void> {
    try {
      await this.prisma.client.carrierCall.create({
        data: { ...call, correlationId: correlationId() },
      });
    } catch (error) {
      this.logger.warn(`Could not log a call to ${call.carrierId}: ${String(error)}`);
    }
  }
}
