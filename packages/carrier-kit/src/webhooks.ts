import { setTimeout as sleep } from 'node:timers/promises';
import type { Counters } from './counters';
import type { ParcelEvent } from './parcels';

/** What a carrier's webhooks look like. */
export interface WebhookFormat {
  /** The body for one or more events. Built again for every try. */
  encode(events: ParcelEvent[]): string;
  /** The signature headers. Built again for every try, with the new time. */
  sign(body: string, sentAt: Date): Record<string, string>;
  /** Events in one request, 1 by default. */
  maxBatch?: number;
  /** How long to wait for more events to fill a batch, 0 by default. */
  lingerMs?: number;
}

export interface WebhookOptions {
  /** Where webhooks go. Without it, none are sent. */
  url?: string;
  /** An answer after this time counts as a failure. */
  timeoutMs?: number;
  /** The wait before each retry. Its length is the number of retries. */
  retryDelaysMs?: number[];
}

/** Five retries over about a minute. */
const RETRY_DELAYS_MS = [2_000, 4_000, 8_000, 16_000, 32_000];

interface Waiting {
  event: ParcelEvent;
  retries: number;
  dueAt: number;
  /** Do not send this together with the events before it. */
  startsBatch: boolean;
  batchLimit: number;
}

/**
 * Sends one request at a time, so that events leave in the order they were
 * added. A failed one waits for its retry and does not hold up the others.
 */
export class WebhookQueue {
  url: string | undefined;
  private readonly timeoutMs: number;
  private readonly retryDelaysMs: number[];
  private readonly maxBatch: number;
  private readonly lingerMs: number;
  private waiting: Waiting[] = [];
  private sending = false;
  private timer: NodeJS.Timeout | undefined;
  private stop = new AbortController();

  constructor(
    private readonly format: WebhookFormat,
    options: WebhookOptions,
    private readonly now: () => Date,
    private readonly counters: Counters,
    private readonly log: (message: string, details: object) => void,
  ) {
    this.url = options.url;
    this.timeoutMs = options.timeoutMs ?? 5_000;
    this.retryDelaysMs = options.retryDelaysMs ?? RETRY_DELAYS_MS;
    this.maxBatch = format.maxBatch ?? 1;
    this.lingerMs = format.lingerMs ?? 0;
  }

  add(event: ParcelEvent, startsBatch = false): void {
    if (!this.url) return;
    const dueAt = Date.now() + this.lingerMs;
    this.waiting.push({ event, retries: 0, dueAt, startsBatch, batchLimit: this.maxBatch });
    this.wake();
  }

  /** Waits until every event is delivered or given up. Does not wait for batches to fill. */
  async drain(): Promise<void> {
    while (this.sending || this.waiting.length > 0) {
      for (const item of this.waiting) if (item.retries === 0) item.dueAt = 0;
      this.wake();
      await sleep(5);
    }
  }

  /** Forgets everything that has not been delivered. */
  clear(): void {
    this.stop.abort();
    this.stop = new AbortController();
    clearTimeout(this.timer);
    this.waiting = [];
  }

  /** Sleeps until the next event is due, then sends all that are. */
  private wake(): void {
    clearTimeout(this.timer);
    if (this.sending || this.waiting.length === 0) return;
    const next = Math.min(...this.waiting.map((item) => item.dueAt));
    this.timer = setTimeout(() => void this.sendDue(), Math.max(0, next - Date.now()));
  }

  private async sendDue(): Promise<void> {
    this.sending = true;
    try {
      for (let batch = this.takeBatch(); batch.length > 0; batch = this.takeBatch()) {
        await this.send(batch);
      }
    } finally {
      this.sending = false;
      this.wake();
    }
  }

  private takeBatch(): Waiting[] {
    const now = Date.now();
    const start = this.waiting.findIndex((item) => item.dueAt <= now);
    const [first, ...rest] = start === -1 ? [] : this.waiting.slice(start);
    if (!first) return [];
    const batch = [first];
    for (const item of rest) {
      if (item.startsBatch || batch.length >= first.batchLimit) break;
      // A new event may join before its linger time is over. A retry has to wait.
      if (item.retries === 0 || item.dueAt <= now) batch.push(item);
    }
    this.waiting = this.waiting.filter((item) => !batch.includes(item));
    return batch;
  }

  private async send(batch: Waiting[]): Promise<void> {
    const { signal } = this.stop;
    const body = this.format.encode(batch.map((item) => item.event));
    const headers = this.format.sign(body, this.now());
    const delivered = await this.post(body, headers, signal);
    if (signal.aborted) return;
    if (delivered) {
      this.counters.webhooksDelivered += 1;
      return;
    }

    this.counters.webhooksFailed += 1;
    const failedAt = Date.now();
    for (const item of batch) {
      const delay = this.retryDelaysMs[item.retries];
      if (delay === undefined) {
        this.counters.eventsGivenUp += 1;
        const { trackingNumber, status } = item.event;
        this.log('gave up on a webhook', { url: this.url, trackingNumber, status });
        continue;
      }
      this.waiting.push({
        ...item,
        retries: item.retries + 1,
        dueAt: failedAt + delay,
        startsBatch: false,
        // A batch that failed comes back in two halves.
        batchLimit: Math.ceil(batch.length / 2),
      });
    }
  }

  private async post(
    body: string,
    headers: Record<string, string>,
    stop: AbortSignal,
  ): Promise<boolean> {
    if (!this.url) return false;
    try {
      const response = await fetch(this.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body,
        redirect: 'manual',
        signal: AbortSignal.any([stop, AbortSignal.timeout(this.timeoutMs)]),
      });
      await response.body?.cancel();
      return response.ok;
    } catch {
      return false;
    }
  }
}
