import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { backoffDelay, type JobProcessor } from '../../platform/jobs/job-queue';
import { ProcessorRegistry } from '../../platform/jobs/processor-registry';
import { PaymentProvider, type PaymentResult } from './payment-provider';
import { PaymentsRepository, type DuePayment } from './payments.repository';
import { PaymentsService } from './payments.service';

const BATCH_SIZE = 20;
const PROVIDER_TIMEOUT_MS = 5000;
/** How long one worker keeps a payment. Has to be a lot longer than the timeout. */
const CLAIM_MS = 2 * 60_000;

/** Waits 15 seconds, then 30, 60... and never longer than an hour. */
const BACKOFF_MS = 15_000;
const MAX_WAIT_MS = 60 * 60_000;
/** About half an hour without an answer. From here on somebody should call the provider. */
const TRIES_BEFORE_ALARM = 8;

/**
 * Sends new payments to the provider, and the ones that got no answer once more. It never
 * gives up on those: the money may be taken, so `failed` would be a guess, and the customer
 * would pay again. Repeating is safe, because the provider knows the id.
 */
@Injectable()
export class PaymentRun implements JobProcessor, OnModuleInit {
  readonly queue = 'payments';
  readonly concurrency = 1;
  readonly everyMs = 2000;
  private readonly logger = new Logger('PaymentRun');

  constructor(
    private readonly processors: ProcessorRegistry,
    private readonly repository: PaymentsRepository,
    private readonly payments: PaymentsService,
    private readonly provider: PaymentProvider,
  ) {}

  onModuleInit(): void {
    this.processors.register(this);
  }

  handle(): Promise<void> {
    return this.run(new Date());
  }

  /** Everything that is due at `now`. Two runs at the same time are fine. */
  async run(now: Date): Promise<void> {
    const claimedUntil = new Date(now.getTime() + CLAIM_MS);
    const due = await this.repository.claimDue(now, claimedUntil, BATCH_SIZE);
    await Promise.all(due.map((payment) => this.charge(payment, now)));
  }

  private async charge(payment: DuePayment, now: Date): Promise<void> {
    const { id, attempts, amountCents, invoice } = payment;
    const started = performance.now();
    const log = (outcome: string) => ({
      message: 'Payment',
      paymentId: id,
      invoice: invoice.number,
      outcome,
      attempts,
      durationMs: Math.round(performance.now() - started),
    });

    let result: PaymentResult;
    try {
      result = await this.provider.charge(
        {
          id,
          invoiceNumber: invoice.number,
          amountCents,
          currency: invoice.currency,
          // Only a payment that is done has none, and those are never due.
          cardToken: payment.cardToken!,
          attempt: attempts,
        },
        AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
      );
    } catch (error) {
      const waitMs = Math.min(backoffDelay(attempts, BACKOFF_MS), MAX_WAIT_MS);
      await this.repository.retryAt(id, new Date(now.getTime() + waitMs), String(error));
      const entry = { ...log('no answer'), error: String(error) };
      if (attempts >= TRIES_BEFORE_ALARM) this.logger.error(entry);
      else this.logger.warn(entry);
      return;
    }
    await this.payments.finish(payment, result);
    this.logger.log(log(result.approved ? 'approved' : 'declined'));
  }
}
