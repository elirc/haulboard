import { WEBHOOK_TEST_TYPE } from '@haulboard/contracts';
import type { Prisma, WebhookDelivery, WebhookSubscription } from '@haulboard/db';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { runWithCorrelation } from '../../platform/http/correlation';
import { retryAfterMs } from '../../platform/http/retry-after';
import type { JobProcessor } from '../../platform/jobs/job-queue';
import { ProcessorRegistry } from '../../platform/jobs/processor-registry';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { DeadLettersService } from './dead-letters.service';
import { nextTryAt } from './retry-schedule';
import { signatureHeader } from './signature';
import { WebhookHealth } from './webhook-health';
import { postWebhook, type WebhookAnswer } from './webhook-request';
import { TargetRefusedError, WebhookTargets } from './webhook-targets';

const BATCH_SIZE = 50;

/**
 * So that receivers that are slow, or far behind, cannot fill the batches of the others. One
 * customer can have 20 webhooks, which is why a limit for each webhook is not enough.
 */
const PER_WEBHOOK = 5;
const PER_CUSTOMER = 20;

const TIMEOUT_MS = 5000;

/** How long a claimed delivery belongs to one worker, as in `MessageSender`. */
const CLAIM_MS = 2 * 60_000;

type ClaimedDelivery = WebhookDelivery & { subscription: WebhookSubscription };

/** `error` is null when the receiver has it. Customers read it. */
interface Outcome {
  error: string | null;
  answer?: WebhookAnswer;
}

/**
 * Sends the deliveries that are due. Like the messages they have no job of their own: the
 * rows are the queue, and one that waits 12 hours for its last try does not depend on Redis.
 */
@Injectable()
export class WebhookSender implements JobProcessor, OnModuleInit {
  readonly queue = 'webhook-delivery';
  readonly concurrency = 1;
  readonly everyMs = 2000;
  private readonly logger = new Logger('Webhooks');

  constructor(
    private readonly prisma: PrismaService,
    private readonly targets: WebhookTargets,
    private readonly health: WebhookHealth,
    private readonly deadLetters: DeadLettersService,
    private readonly processors: ProcessorRegistry,
  ) {}

  onModuleInit(): void {
    this.processors.register(this);
  }

  async handle(): Promise<void> {
    let batch: ClaimedDelivery[];
    do {
      batch = await this.claimDue();
      await Promise.all(
        batch.map((delivery) =>
          runWithCorrelation(delivery.correlationId ?? delivery.id, () => this.deliver(delivery)),
        ),
      );
    } while (batch.length > 0);
  }

  /** Commits before anything is sent, so that no lock waits for a receiver. */
  private claimDue(): Promise<ClaimedDelivery[]> {
    return this.prisma.transaction(async (tx) => {
      const due = await tx.$queryRaw<{ id: string }[]>`
        SELECT id
        FROM (
          SELECT due.id, due.next_try_at,
            row_number() OVER (PARTITION BY s.customer_id ORDER BY due.next_try_at) AS place
          FROM webhook_subscriptions s
          CROSS JOIN LATERAL (
            SELECT d.id, d.next_try_at
            FROM webhook_deliveries d
            WHERE d.subscription_id = s.id
              AND d.status = 'queued'
              AND d.next_try_at <= now()
              AND (s.status = 'active' OR d.event_type = ${WEBHOOK_TEST_TYPE})
            ORDER BY d.next_try_at
            LIMIT ${PER_WEBHOOK}
            FOR UPDATE OF d SKIP LOCKED
          ) due
        ) ranked
        WHERE place <= ${PER_CUSTOMER}
        ORDER BY next_try_at
        LIMIT ${BATCH_SIZE}`;
      if (due.length === 0) return [];

      const where = { id: { in: due.map((row) => row.id) } };
      await tx.webhookDelivery.updateMany({
        where,
        data: { nextTryAt: new Date(Date.now() + CLAIM_MS) },
      });
      return tx.webhookDelivery.findMany({ where, include: { subscription: true } });
    });
  }

  private async deliver({ subscription, ...delivery }: ClaimedDelivery): Promise<void> {
    const start = performance.now();
    const outcome = await this.send(delivery, subscription);
    this.logger.log({
      message: outcome.error ? 'Webhook failed' : 'Webhook delivered',
      webhookId: subscription.id,
      deliveryId: delivery.id,
      attempt: delivery.attempts + 1,
      httpStatus: outcome.answer?.status ?? null,
      durationMs: Math.round(performance.now() - start),
    });

    await this.prisma.transaction(async (tx) => {
      // The webhook before the delivery, as when it is deleted. The other way round, the two
      // could wait for each other. A test says nothing about how the real ones are doing.
      if (delivery.eventType !== WEBHOOK_TEST_TYPE) {
        if (outcome.error) await this.health.tryFailed(tx, subscription.id, outcome.error);
        else await this.health.tryWorked(tx, subscription.id);
      }
      // No row when the customer deleted the webhook in the meantime, or when we took so long
      // that somebody else has written a result. Theirs counts.
      const [row] = await tx.webhookDelivery.updateManyAndReturn({
        where: { id: delivery.id, status: 'queued', attempts: delivery.attempts },
        data: afterTry(delivery, outcome),
      });
      if (row?.status === 'failed' && row.eventType !== WEBHOOK_TEST_TYPE) {
        await this.deadLetters.add(tx, row);
      }
    });
  }

  private async send(
    { id, body }: WebhookDelivery,
    { url: target, ...subscription }: WebhookSubscription,
  ): Promise<Outcome> {
    try {
      const url = new URL(target);
      const answer = await postWebhook({
        url,
        body,
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Haulboard-Webhooks/1',
          'X-Haulboard-Delivery': id,
          'X-Haulboard-Signature': signatureHeader(secretsOf(subscription), body, new Date()),
        },
        lookup: this.targets.lookupFor(url),
        timeoutMs: TIMEOUT_MS,
      });
      return { answer, error: refusal(answer.status) };
    } catch (error) {
      return { error: reasonOf(error as NodeJS.ErrnoException) };
    }
  }
}

function afterTry(
  delivery: WebhookDelivery,
  { error, answer }: Outcome,
): Prisma.WebhookDeliveryUpdateManyMutationInput {
  const now = new Date();
  const attempts = delivery.attempts + 1;
  const result = {
    attempts,
    lastError: error,
    responseStatus: answer?.status ?? null,
    // PostgreSQL cannot store this character in a text, and a receiver can send anything.
    responseBody: answer?.body.replaceAll('\0', '') ?? null,
  };
  if (!error) return { ...result, status: 'delivered', deliveredAt: now };

  // Whoever pressed the button is waiting for the result, and can press it again.
  const isTest = delivery.eventType === WEBHOOK_TEST_TYPE;
  const waitMs = retryAfterMs(answer?.retryAfter ?? null, now.getTime());
  const next = isTest ? null : nextTryAt(attempts, waitMs, now);
  return next ? { ...result, nextTryAt: next } : { ...result, status: 'failed' };
}

function secretsOf({
  secret,
  previousSecret,
  previousSecretUntil,
}: Pick<WebhookSubscription, 'secret' | 'previousSecret' | 'previousSecretUntil'>): string[] {
  const oldCounts = previousSecret && previousSecretUntil && previousSecretUntil > new Date();
  return oldCounts ? [secret, previousSecret] : [secret];
}

function refusal(status: number): string | null {
  if (status >= 200 && status < 300) return null;
  const answered = `The receiver answered with ${status}`;
  return status >= 300 && status < 400 ? `${answered}, and we do not follow redirects` : answered;
}

function reasonOf(error: NodeJS.ErrnoException): string {
  if (error instanceof TargetRefusedError) return error.message;
  if (error.code === 'ABORT_ERR') return `No answer within ${TIMEOUT_MS / 1000} seconds`;
  return `We could not connect (${error.code ?? error.name})`;
}
