import { json, RateLimiter, type CarrierAnswer } from '@haulboard/carrier-kit';
import { randomUUID } from 'node:crypto';

const LIFETIME_SECONDS = 900;
const REQUESTS_PER_MINUTE = 10;

/** `POST /oauth/token` and the tokens it has given out. */
export class Tokens {
  private readonly expiry = new Map<string, number>();
  private readonly limiter = new RateLimiter();

  constructor(
    private readonly clientId: string,
    private readonly clientSecret: string,
    private readonly now: () => Date,
  ) {}

  issue(body: string): CarrierAnswer {
    const waitMs = this.limiter.take(REQUESTS_PER_MINUTE, this.now());
    if (waitMs > 0) {
      const wait = { 'Retry-After': String(Math.ceil(waitMs / 1000)) };
      return json(429, { error: 'too_many_requests' }, wait);
    }
    const form = new URLSearchParams(body);
    if (form.get('grant_type') !== 'client_credentials') {
      return json(400, { error: 'unsupported_grant_type' });
    }
    if (
      form.get('client_id') !== this.clientId ||
      form.get('client_secret') !== this.clientSecret
    ) {
      return json(401, { error: 'invalid_client' });
    }
    const token = randomUUID();
    this.expiry.set(token, this.now().getTime() + LIFETIME_SECONDS * 1000);
    return json(200, {
      access_token: token,
      token_type: 'Bearer',
      expires_in: LIFETIME_SECONDS,
    });
  }

  isValid(authorization: string | undefined): boolean {
    const [, token] = /^Bearer (.+)$/.exec(authorization ?? '') ?? [];
    const expiry = token && this.expiry.get(token);
    return Boolean(expiry && expiry > this.now().getTime());
  }

  clear(): void {
    this.expiry.clear();
    this.limiter.clear();
  }
}
