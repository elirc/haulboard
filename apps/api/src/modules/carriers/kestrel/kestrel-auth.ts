import { Logger } from '@nestjs/common';
import { z } from 'zod';
import { retryAfterMs } from '../../../platform/http/retry-after';
import type { CallOutcome, CarrierCallLog } from '../carrier-call-log';
import {
  CarrierError,
  CarrierRateLimited,
  CarrierUnavailable,
  LOGIN_RETRY_MS,
} from '../carrier-errors';

/** A token is replaced this long before it expires, so that it does not expire on the way. */
const MARGIN_MS = 30_000;

const tokenAnswer = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
});

export interface KestrelLogin {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
}

/**
 * Gets tokens from Kestrel and shares them. Kestrel gives out 10 a minute, so calls that
 * need one at the same time wait for the same request.
 */
export class KestrelAuth {
  private token: { value: string; expiresAt: number } | null = null;
  private pending: Promise<string> | null = null;
  private readonly logger = new Logger(KestrelAuth.name);

  constructor(
    private readonly login: KestrelLogin,
    private readonly log: Pick<CarrierCallLog, 'record'>,
    private readonly now: () => number = Date.now,
  ) {}

  getToken(): Promise<string> {
    if (this.token && this.token.expiresAt > this.now()) return Promise.resolve(this.token.value);
    this.pending ??= this.requestToken().finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  /** Call this when Kestrel refuses a token. A newer one stays, because it may still be good. */
  forget(value: string): void {
    if (this.token?.value === value) this.token = null;
  }

  private async requestToken(): Promise<string> {
    const { baseUrl, clientId, clientSecret } = this.login;
    const startedAt = new Date();
    const start = performance.now();
    let httpStatus: number | null = null;
    let outcome: CallOutcome = 'ok';
    try {
      const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/oauth/token`, {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: clientId,
          client_secret: clientSecret,
        }),
        // Following one would send the secret to wherever it points.
        redirect: 'manual',
      });
      httpStatus = response.status;
      if (!response.ok) {
        await response.body?.cancel();
        throw this.refusal(response);
      }
      const answer = tokenAnswer.parse(await response.json());
      const expiresAt = this.now() + answer.expires_in * 1000 - MARGIN_MS;
      this.token = { value: answer.access_token, expiresAt };
      return answer.access_token;
    } catch (error) {
      const failure =
        error instanceof CarrierError
          ? error
          : new CarrierUnavailable('kestrel', 'kestrel did not give us a token', { cause: error });
      outcome = failure.kind;
      throw failure;
    } finally {
      await this.log.record({
        carrierId: 'kestrel',
        operation: 'get_token',
        attempt: 1,
        outcome,
        httpStatus,
        startedAt,
        durationMs: Math.round(performance.now() - start),
      });
    }
  }

  private refusal({ status, headers }: Response): CarrierError {
    if (status === 429) {
      return new CarrierRateLimited('kestrel', 'kestrel gives us no more tokens for now', {
        retryAfterMs: retryAfterMs(headers.get('retry-after'), this.now()),
      });
    }
    if (status >= 500) {
      return new CarrierUnavailable('kestrel', `kestrel answered ${status} to a token request`);
    }
    // As for a 401 in the shared client: it is not about the call that needs the token.
    const message = `kestrel refuses our login (${status})`;
    this.logger.error(message);
    return new CarrierUnavailable('kestrel', message, { retryAfterMs: LOGIN_RETRY_MS });
  }
}
