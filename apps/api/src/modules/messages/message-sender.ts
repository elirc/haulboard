import type { OutboundMessage, Prisma } from '@haulboard/db';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { backoffDelay, type JobProcessor } from '../../platform/jobs/job-queue';
import { ProcessorRegistry } from '../../platform/jobs/processor-registry';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { MessageProvider, MessageRejectedError } from './message-provider';
import { afterQuietHours } from './quiet-hours';

const BATCH_SIZE = 20;
const SEND_TIMEOUT_MS = 5000;

/**
 * How long a claimed message belongs to one worker. If that worker stops, another one
 * picks the message up afterwards. Has to be a lot longer than the timeout.
 */
const CLAIM_MS = 2 * 60_000;

/** Waits 1, 2, 4... minutes, so the last try comes a little over two hours after the first. */
const MAX_ATTEMPTS = 8;
const BACKOFF_MS = 60_000;

/**
 * Sends the messages that are due. There is no job per message: the row is saved with the
 * change that caused it, so nothing can get lost between the database and Redis, and a
 * text can wait all night without a job that has to live that long.
 */
@Injectable()
export class MessageSender implements JobProcessor, OnModuleInit {
  readonly queue = 'messages';
  readonly concurrency = 1;
  readonly everyMs = 2000;
  private readonly logger = new Logger('Messages');

  constructor(
    private readonly prisma: PrismaService,
    private readonly provider: MessageProvider,
    private readonly processors: ProcessorRegistry,
  ) {}

  onModuleInit(): void {
    this.processors.register(this);
  }

  async handle(): Promise<void> {
    let batch: OutboundMessage[];
    do {
      batch = await this.claimDue();
      await Promise.all(batch.map((message) => this.deliver(message)));
    } while (batch.length === BATCH_SIZE);
  }

  /** Commits before anything is sent, so that no lock waits for the provider. */
  private claimDue(): Promise<OutboundMessage[]> {
    return this.prisma.transaction(async (tx) => {
      const due = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM outbound_messages
        WHERE status = 'queued' AND send_at <= now()
        ORDER BY send_at
        LIMIT ${BATCH_SIZE}
        FOR UPDATE SKIP LOCKED`;
      if (due.length === 0) return [];

      const where = { id: { in: due.map((row) => row.id) } };
      await tx.outboundMessage.updateMany({
        where,
        data: { sendAt: new Date(Date.now() + CLAIM_MS) },
      });
      return tx.outboundMessage.findMany({ where });
    });
  }

  private async deliver(message: OutboundMessage): Promise<void> {
    const attempts = message.attempts + 1;
    const now = new Date();
    let sendAt = now;
    let providerId = '';
    try {
      // Checked here and not when the message is written, because a retry can end up at night.
      if (message.timeZone) sendAt = afterQuietHours(now, message.timeZone);
      if (sendAt <= now) {
        providerId = await this.provider.send(
          { ...message, body: message.body ?? '', attempt: attempts },
          AbortSignal.timeout(SEND_TIMEOUT_MS),
        );
      }
    } catch (error) {
      return this.recordFailure(message, attempts, error as Error);
    }
    if (sendAt > now) return this.updateQueued(message, { sendAt });

    // Also when somebody withdrew it a moment ago, because it did go out.
    await this.prisma.client.outboundMessage.update({
      where: { id: message.id },
      data: {
        status: 'sent',
        attempts,
        providerId,
        sentAt: new Date(),
        lastError: null,
        ...withoutSecret(message),
      },
    });
  }

  private async recordFailure(message: OutboundMessage, attempts: number, error: Error) {
    const label = `${message.channel} "${message.template}" ${message.id}`;
    const failure = { attempts, lastError: error.message };
    if (error instanceof MessageRejectedError || attempts >= MAX_ATTEMPTS) {
      this.logger.error(`${label} failed for good after ${attempts} tries: ${error.message}`);
      await this.updateQueued(message, { ...failure, status: 'failed', ...withoutSecret(message) });
    } else {
      this.logger.warn(`${label} try ${attempts}: ${error.message}`);
      const sendAt = new Date(Date.now() + backoffDelay(attempts, BACKOFF_MS));
      await this.updateQueued(message, { ...failure, sendAt });
    }
  }

  /** A message that was withdrawn in the meantime stays withdrawn. */
  private async updateQueued(
    { id }: OutboundMessage,
    data: Prisma.OutboundMessageUpdateManyMutationInput,
  ): Promise<void> {
    await this.prisma.client.outboundMessage.updateMany({ where: { id, status: 'queued' }, data });
  }
}

/** Nobody needs a password link in our database once it is on its way. */
function withoutSecret(message: OutboundMessage): { body?: null } {
  return message.secret ? { body: null } : {};
}
