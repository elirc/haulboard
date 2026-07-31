import type { InboundWebhookReceipt, Prisma } from '@haulboard/db';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { correlationId, runWithCorrelation } from '../../../platform/http/correlation';
import {
  JobQueue,
  UnrecoverableJobError,
  type Job,
  type JobProcessor,
} from '../../../platform/jobs/job-queue';
import { ProcessorRegistry } from '../../../platform/jobs/processor-registry';
import { PrismaService } from '../../../platform/prisma/prisma.service';
import type { CarrierEvent } from '../../carriers/carrier-adapter';
import { TrackingService } from '../tracking.service';
import { readPronghornWebhook } from './pronghorn.webhook';

/** One for each carrier that sends webhooks. Throws when it cannot read the body. */
const READERS: Record<string, (body: string) => CarrierEvent[]> = {
  pronghorn: readPronghornWebhook,
};

/** With a base of 2 seconds, the last try comes about 20 minutes after the first. */
const ATTEMPTS = 10;
const BACKOFF_MS = 2_000;

/** Longer than all tries together, so that a sweep leaves alone what is still in progress. */
const FORGOTTEN_AFTER_MS = 30 * 60 * 1000;
const SWEEP_LIMIT = 500;

export interface AcceptedWebhook {
  carrierId: string;
  headers: Prisma.InputJsonObject;
  body: string;
}

/**
 * Keeps every webhook whose signature is right, and works on it in a job. The receipt
 * stays when that fails, so nothing is lost: set its status back to "pending" and the
 * next sweep tries again, for example after a bug is fixed.
 */
@Injectable()
export class InboundWebhooksService implements JobProcessor, OnModuleInit {
  readonly queue = 'inbound-webhooks';
  /** For the sweep. */
  readonly everyMs = 5 * 60 * 1000;
  private readonly logger = new Logger('InboundWebhooks');

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobQueue,
    private readonly processors: ProcessorRegistry,
    private readonly tracking: TrackingService,
  ) {}

  onModuleInit(): void {
    this.processors.register(this);
  }

  /**
   * When this throws, the carrier gets a 5xx and sends the webhook again. The first
   * receipt can be there already. That is fine, because the events in it count once.
   */
  async accept(webhook: AcceptedWebhook): Promise<void> {
    const { id, carrierId } = await this.prisma.client.inboundWebhookReceipt.create({
      data: { ...webhook, correlationId: correlationId() },
    });
    await this.enqueue(carrierId, id, `receipt-${id}`);
  }

  async handle(job: Job): Promise<void> {
    if (job.name === 'tick') return this.sweep();

    const { receiptId } = job.data as { receiptId: string };
    const id = BigInt(receiptId);
    const receipt = await this.prisma.client.inboundWebhookReceipt.findUnique({ where: { id } });
    if (!receipt || receipt.status === 'processed') return;
    try {
      // Logs and events carry the id of the request that brought the webhook.
      await runWithCorrelation(receipt.correlationId ?? `receipt_${id}`, () =>
        this.process(receipt),
      );
    } catch (error) {
      const isLast = error instanceof UnrecoverableJobError || job.attempt >= job.maxAttempts;
      // After a sweep there can be two jobs, and the other one may have made it.
      await this.prisma.client.inboundWebhookReceipt.updateMany({
        where: { id, status: { not: 'processed' } },
        data: { status: isLast ? 'failed' : 'pending', error: messageOf(error) },
      });
      throw error;
    }
    await this.prisma.client.inboundWebhookReceipt.update({
      where: { id },
      data: { status: 'processed', error: null, processedAt: new Date() },
    });
  }

  private async process({ carrierId, body, receivedAt }: InboundWebhookReceipt): Promise<void> {
    for (const event of this.read(carrierId, body)) {
      await this.tracking.record(carrierId, event, receivedAt);
    }
  }

  private read(carrierId: string, body: string): CarrierEvent[] {
    const reader = READERS[carrierId];
    if (!reader) throw new UnrecoverableJobError(`Nobody reads webhooks of ${carrierId}`);
    try {
      return reader(body);
    } catch (error) {
      throw new UnrecoverableJobError(`We cannot read the body: ${messageOf(error)}`);
    }
  }

  /** Receipts without a job: we stopped between saving and queueing, or Redis lost it. */
  private async sweep(): Promise<void> {
    const now = Date.now();
    const forgotten = await this.prisma.client.inboundWebhookReceipt.findMany({
      where: { status: 'pending', receivedAt: { lt: new Date(now - FORGOTTEN_AFTER_MS) } },
      orderBy: { receivedAt: 'asc' },
      take: SWEEP_LIMIT,
      select: { id: true, carrierId: true },
    });
    if (forgotten.length === 0) return;
    this.logger.warn(`Queueing ${forgotten.length} webhook receipts again`);
    // A new id in each period: the queue remembers old ones and would ignore the job. In
    // the same period it is ignored, so a sweep does not pile up jobs for one receipt.
    const period = Math.floor(now / FORGOTTEN_AFTER_MS);
    for (const { id, carrierId } of forgotten) {
      await this.enqueue(carrierId, id, `receipt-${id}-${period}`);
    }
  }

  private enqueue(carrierId: string, id: bigint, jobId: string): Promise<void> {
    const options = { jobId, attempts: ATTEMPTS, backoffMs: BACKOFF_MS };
    return this.jobs.add(this.queue, carrierId, { receiptId: id.toString() }, options);
  }
}

function messageOf(error: unknown): string {
  if (error instanceof z.ZodError) return z.prettifyError(error);
  return error instanceof Error ? error.message : String(error);
}
