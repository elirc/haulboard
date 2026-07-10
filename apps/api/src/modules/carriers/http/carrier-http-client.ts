import { Logger } from '@nestjs/common';
import { setTimeout as sleep } from 'node:timers/promises';
import type { z } from 'zod';
import { backoffDelay } from '../../../platform/jobs/job-queue';
import type { CallOutcome, CarrierCallLog } from '../carrier-call-log';
import {
  CarrierError,
  CarrierRateLimited,
  CarrierRejected,
  CarrierTimeout,
  CarrierUnavailable,
  type Rejection,
} from '../carrier-errors';
import { CircuitBreaker, type CircuitSettings } from './circuit-breaker';
import { retryAfterMs } from './retry-after';

export interface HttpAnswer {
  status: number;
  headers: Headers;
  body: Buffer;
}

export interface CarrierConnection {
  carrierId: string;
  baseUrl: string;
  /** Sent with every call, for example the login. */
  headers?: Record<string, string>;
  /** Reads the body of a 4xx. Without it the code is "HTTP_422", for example. */
  readRejection?: (answer: HttpAnswer) => Rejection;
}

export interface ClientSettings {
  /** For one try, from connecting to the last byte. */
  timeoutMs: number;
  /** Tries in total, the first one included. */
  attempts: number;
  /** The wait before the second try. It doubles after that. */
  backoffMs: number;
  /** For all tries together. A try that would not fit any more is not started. */
  budgetMs: number;
  circuit: CircuitSettings;
  now: () => number;
}

const DEFAULTS: ClientSettings = {
  timeoutMs: 5_000,
  attempts: 3,
  backoffMs: 250,
  budgetMs: 20_000,
  circuit: { failures: 5, openMs: 30_000 },
  now: Date.now,
};

/** Upper limits when somebody is looking at a spinner. They leave room for two tries. */
const INTERACTIVE = { timeoutMs: 3_000, budgetMs: 8_000 };

export interface CarrierCall<T> {
  /** The name in the call log, such as "create_label". */
  operation: string;
  method: 'GET' | 'POST' | 'DELETE';
  /** A path, or a full URL that came from the carrier. */
  url: string;
  headers?: Record<string, string>;
  body?: string;
  /**
   * True when a second call does no harm although the first one may have worked: for
   * reads, and for writes with a key that the carrier remembers. Nothing else.
   */
  canRepeat: boolean;
  /** Somebody waits for the answer, so give up sooner. */
  interactive?: boolean;
  /**
   * Turns a 2xx answer into the result. Throw a `CarrierError` for a carrier that
   * reports problems with a 200. Any other error means that the answer is unreadable.
   */
  read: (answer: HttpAnswer) => T;
}

export function readJson<T>({ body }: HttpAnswer, schema: z.ZodType<T>): T {
  return schema.parse(JSON.parse(body.toString('utf8')));
}

/** These fail before the request is sent. */
const NOT_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT']);

const isOutage = (error: unknown): boolean =>
  error instanceof CarrierTimeout || error instanceof CarrierUnavailable;

/**
 * All HTTP calls to one carrier. It gives every call a timeout, repeats what is safe to
 * repeat, stops calling a carrier that keeps failing, and logs every try.
 */
export class CarrierHttpClient {
  private readonly settings: ClientSettings;
  private readonly circuit: CircuitBreaker;
  private readonly baseUrl: string;
  private readonly logger = new Logger(CarrierHttpClient.name);

  constructor(
    private readonly carrier: CarrierConnection,
    private readonly log: Pick<CarrierCallLog, 'record'>,
    settings: Partial<ClientSettings> = {},
  ) {
    this.settings = { ...DEFAULTS, ...settings };
    this.baseUrl = carrier.baseUrl.replace(/\/+$/, '');
    const { circuit, now } = this.settings;
    this.circuit = new CircuitBreaker(circuit, now, () =>
      this.logger.warn(`${carrier.carrierId} keeps failing: no calls for ${circuit.openMs} ms`),
    );
  }

  async call<T>(call: CarrierCall<T>): Promise<T> {
    const { attempts, backoffMs, now } = this.settings;
    const url = this.resolve(call.url);
    const { timeoutMs, budgetMs } = this.limits(call);
    const deadline = now() + budgetMs;
    let mayHaveWorked = false;

    for (let attempt = 1; ; attempt++) {
      try {
        this.assertCircuitClosed();
        return await this.circuit.run(() => this.send(call, url, attempt, timeoutMs), isOutage);
      } catch (error) {
        if (!(error instanceof CarrierError)) throw error;
        // A try that surely did nothing does not settle what an earlier one did. That is
        // true for a refusal as well.
        mayHaveWorked ||= error.mayHaveWorked;
        error.mayHaveWorked = mayHaveWorked;
        if (!error.temporary) throw error;

        const waitMs = Math.max(backoffDelay(attempt, backoffMs), error.retryAfterMs ?? 0);
        const isSafe = call.canRepeat || !mayHaveWorked;
        const fits = now() + waitMs + timeoutMs <= deadline;
        if (attempt >= attempts || !isSafe || !fits || this.circuit.waitMs() > waitMs) throw error;
        await sleep(waitMs);
      }
    }
  }

  private async send<T>(
    call: CarrierCall<T>,
    url: URL,
    attempt: number,
    timeoutMs: number,
  ): Promise<T> {
    const startedAt = new Date();
    const start = performance.now();
    const abort = new AbortController();
    // It keeps running while the body is read. A carrier can stop halfway as well.
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    let httpStatus: number | null = null;
    let outcome: CallOutcome = 'ok';
    try {
      const response = await fetch(url, {
        method: call.method,
        headers: { ...this.carrier.headers, ...call.headers },
        body: call.body,
        // Following one would send the login to wherever it points.
        redirect: 'manual',
        signal: abort.signal,
      });
      httpStatus = response.status;
      const body = Buffer.from(await response.arrayBuffer());
      const answer: HttpAnswer = { status: response.status, headers: response.headers, body };
      if (!response.ok) throw this.refusal(answer);
      return this.read(call, answer);
    } catch (error) {
      const failure = this.toCarrierError(error, abort.signal.aborted, timeoutMs);
      outcome = failure.kind;
      throw failure;
    } finally {
      clearTimeout(timer);
      await this.log.record({
        carrierId: this.carrier.carrierId,
        operation: call.operation,
        attempt,
        outcome,
        httpStatus,
        startedAt,
        durationMs: Math.round(performance.now() - start),
      });
    }
  }

  private limits(call: CarrierCall<unknown>): { timeoutMs: number; budgetMs: number } {
    const { timeoutMs, budgetMs } = this.settings;
    if (!call.interactive) return { timeoutMs, budgetMs };
    return {
      timeoutMs: Math.min(timeoutMs, INTERACTIVE.timeoutMs),
      budgetMs: Math.min(budgetMs, INTERACTIVE.budgetMs),
    };
  }

  /** The login goes to the carrier's own host only, also when an answer names another one. */
  private resolve(url: string): URL {
    const { carrierId } = this.carrier;
    const target = url.startsWith('/') ? this.baseUrl + url : url;
    if (!URL.canParse(target) || new URL(target).origin !== new URL(this.baseUrl).origin) {
      const message = 'The answer points to another host';
      throw new CarrierRejected(carrierId, { code: 'FOREIGN_URL', message });
    }
    return new URL(target);
  }

  private assertCircuitClosed(): void {
    const retryAfterMs = this.circuit.waitMs();
    if (retryAfterMs === 0) return;
    const { carrierId } = this.carrier;
    const message = `${carrierId} keeps failing, so we are not calling it for now`;
    throw new CarrierUnavailable(carrierId, message, { retryAfterMs });
  }

  private refusal(answer: HttpAnswer): CarrierError {
    const { carrierId, readRejection } = this.carrier;
    const { status, headers } = answer;
    const waitMs = retryAfterMs(headers.get('retry-after'), this.settings.now());
    if (status === 429) {
      return new CarrierRateLimited(carrierId, `${carrierId} asks us to slow down`, {
        retryAfterMs: waitMs,
      });
    }
    if (status >= 500) {
      // It broke somewhere on the way, so part of the work can be done.
      return new CarrierUnavailable(carrierId, `${carrierId} answered with ${status}`, {
        mayHaveWorked: true,
        retryAfterMs: waitMs,
      });
    }
    let rejection: Rejection = { code: `HTTP_${status}` };
    try {
      if (readRejection) rejection = readRejection(answer);
    } catch {
      // The status alone says enough.
    }
    return new CarrierRejected(carrierId, rejection);
  }

  private read<T>(call: CarrierCall<T>, answer: HttpAnswer): T {
    try {
      return call.read(answer);
    } catch (error) {
      if (error instanceof CarrierError) throw error;
      const { carrierId } = this.carrier;
      throw new CarrierUnavailable(carrierId, `${carrierId} sent an answer that we cannot read`, {
        mayHaveWorked: true,
        cause: error,
      });
    }
  }

  private toCarrierError(error: unknown, timedOut: boolean, timeoutMs: number): CarrierError {
    if (error instanceof CarrierError) return error;
    const { carrierId } = this.carrier;
    if (timedOut) {
      const message = `${carrierId} did not answer within ${timeoutMs} ms`;
      return new CarrierTimeout(carrierId, message, { mayHaveWorked: true, cause: error });
    }
    // fetch hides the reason one level down.
    const reason = (error as { cause?: { code?: string } }).cause?.code ?? 'unknown';
    return new CarrierUnavailable(carrierId, `${carrierId} could not be reached (${reason})`, {
      mayHaveWorked: !NOT_SENT.has(reason),
      cause: error,
    });
  }
}
