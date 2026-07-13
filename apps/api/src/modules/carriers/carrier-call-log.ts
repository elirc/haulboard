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

/** An answer from a carrier does not wait longer than this for its log line. */
const MAX_WAIT_MS = 500;

/** One row in `carrier_calls` for every request we sent, retries included. */
@Injectable()
export class CarrierCallLog {
  private readonly logger = new Logger(CarrierCallLog.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Never throws: a label that was bought must not get lost because of its log line. */
  async record(call: CallRecord): Promise<void> {
    const data = { ...call, correlationId: correlationId() };
    const written = this.prisma.client.carrierCall.create({ data }).then(
      () => undefined,
      (error: unknown) =>
        this.logger.warn(`Could not log a call to ${call.carrierId}: ${String(error)}`),
    );
    let timer: NodeJS.Timeout | undefined;
    const patience = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, MAX_WAIT_MS);
    });
    // After that the row is still written, but nobody waits for it.
    await Promise.race([written, patience]);
    clearTimeout(timer);
  }
}
