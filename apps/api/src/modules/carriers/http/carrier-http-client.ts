import { Logger } from '@nestjs/common';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { retryAfterMs } from '../../../platform/http/retry-after';
import { backoffDelay } from '../../../platform/jobs/job-queue';
import type { CallOutcome, CarrierCallLog } from '../carrier-call-log';
import {
  CarrierError,
  CarrierRateLimited,
  CarrierRejected,
  CarrierTimeout,
  CarrierUnavailable,
  LOGIN_RETRY_MS,
  type Rejection,
} from '../carrier-errors';
import { CircuitBreaker, type CircuitSettings } from './circuit-breaker';

const logger = new Logger('CarrierHttpClient');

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
  /** The same two limits when somebody is looking at a spinner. */
  interactive: { timeoutMs: number; budgetMs: number };
  circuit: CircuitSettings;
  now: () => number;
}

const DEFAULTS: ClientSettings = {
  timeoutMs: 5_000,
  attempts: 3,
  backoffMs: 250,
  budgetMs: 20_000,
  interactive: { timeoutMs: 3_000, budgetMs: 8_000 }, // room for two tries
  circuit: { failures: 5, openMs: 30_000 },
  now: Date.now,
};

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

/** Carriers send other things with a 200 as well, so look before you print it. */
export const isPdf = ({ body }: Pick<HttpAnswer, 'body'>): boolean =>
  body.subarray(0, 5).equals(Buffer.from('%PDF-'));

/**
 * Reads a list one item at a time. An item that we cannot read is logged and left out, so
 * that it does not hide the others.
 */
export function readEach<T>(items: unknown[], schema: z.ZodType<T>, what: string): T[] {
  return items.flatMap((item) => {
    const result = schema.safeParse(item);
    if (result.success) return [result.data];
    logger.error(`Skipped ${what} that we cannot read: ${z.prettifyError(result.error)}`);
    return [];
  });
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
  /** Set by the last `Retry-After`. It counts for every call to this carrier. */
  private notBefore = 0;

  constructor(
    private readonly carrier: CarrierConnection,
    private readonly log: Pick<CarrierCallLog, 'record'>,
    settings: Partial<ClientSettings> = {},
  ) {
    this.settings = { ...DEFAULTS, ...settings };
    this.baseUrl = carrier.baseUrl.replace(/\/+$/, '');
    const { circuit, now } = this.settings;
    this.circuit = new CircuitBreaker(circuit, now, () =>
      logger.warn(`${carrier.carrierId} keeps failing: no calls for ${circuit.openMs} ms`),
    );
  }

  async call<T>(call: CarrierCall<T>): Promise<T> {
    const { attempts, backoffMs, now } = this.settings;
    const url = this.resolve(call.url);
    const { timeoutMs, budgetMs } = call.interactive ? this.settings.interactive : this.settings;
    const deadline = now() + budgetMs;
    let mayHaveWorked = false;

    for (let attempt = 1; ; attempt++) {
      try {
        this.assertMayCall();
        return await this.circuit.run(() => this.send(call, url, attempt, timeoutMs), isOutage);
      } catch (error) {
        if (!(error instanceof CarrierError)) throw error;
        // A try that surely did nothing does not settle what an earlier one did. That is
        // true for a refusal as well.
        mayHaveWorked ||= error.mayHaveWorked;
        error.mayHaveWorked = mayHaveWorked;
        if (!error.temporary) throw error;

        // Added up, so that calls that were stopped together do not come back together.
        const waitMs = (error.retryAfterMs ?? 0) + backoffDelay(attempt, backoffMs);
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
      if (failure instanceof CarrierRateLimited) this.holdCalls(failure.retryAfterMs ?? 0);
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

  private holdCalls(waitMs: number): void {
    this.notBefore = Math.max(this.notBefore, this.settings.now() + waitMs);
  }

  private assertMayCall(): void {
    const { carrierId } = this.carrier;
    const heldMs = this.notBefore - this.settings.now();
    if (heldMs > 0) {
      const message = `${carrierId} asked us to slow down, so we are not calling it for now`;
      throw new CarrierRateLimited(carrierId, message, { retryAfterMs: heldMs });
    }
    const openMs = this.circuit.waitMs();
    if (openMs > 0) {
      const message = `${carrierId} keeps failing, so we are not calling it for now`;
      throw new CarrierUnavailable(carrierId, message, { retryAfterMs: openMs });
    }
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
    if (status === 401 || status === 403) {
      // About our login and not about this call, so the same call works once that is fixed.
      const message = `${carrierId} refuses our login (${status})`;
      logger.error(message);
      return new CarrierUnavailable(carrierId, message, { retryAfterMs: LOGIN_RETRY_MS });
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
