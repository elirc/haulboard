import { Injectable, Logger } from '@nestjs/common';
import { RateLimitedError } from '../../platform/http/errors';
import { networkOf } from '../../platform/rate-limit/network';
import { RateLimiter } from '../../platform/rate-limit/rate-limiter';
import { hashToken } from './tokens';

const windowMs = 15 * 60 * 1000;

interface PasswordLimit {
  name: string;
  /** Wrong passwords in one window. */
  limit: number;
  key: (email: string, network: string) => string;
}

const LIMITS: PasswordLimit[] = [
  // One stranger cannot lock somebody out, because their own address is part of the key.
  { name: 'email-and-address', limit: 10, key: (email, network) => `${email} ${network}` },
  // One address that tries many accounts. A whole office can share one address.
  { name: 'address', limit: 100, key: (_email, network) => network },
  // Many addresses that try one account. Whoever has ten of them can lock the real
  // person out for a while. The alternative is that a large network can guess forever.
  { name: 'email', limit: 100, key: (email) => email },
];

/** Slows down password guessing, wherever we check a password. */
@Injectable()
export class PasswordGuard {
  private readonly logger = new Logger('PasswordGuard');

  constructor(private readonly limiter: RateLimiter) {}

  /**
   * Runs `check`, which returns null for a wrong password. The try is counted before
   * the check, so that parallel guesses cannot slip past the limit, and is taken off
   * again unless the password was wrong.
   */
  async run<T>(
    email: string,
    ip: string | null,
    check: () => Promise<T | null>,
  ): Promise<T | null> {
    const network = ip ? networkOf(ip) : 'unknown';
    const counted: string[] = [];
    let wrong = false;
    try {
      for (const { name, limit, key } of LIMITS) {
        const counter = `password:${name}:${hashToken(key(email, network))}`;
        const { allowed, resetMs } = await this.limiter.hit(counter, { limit, windowMs });
        if (!allowed) {
          this.logger.warn({ message: 'Password limit reached', limit: name, ip });
          throw new RateLimitedError(Math.ceil(resetMs / 1000));
        }
        counted.push(counter);
      }
      const result = await check();
      wrong = result === null;
      return result;
    } finally {
      if (!wrong) await Promise.all(counted.map((counter) => this.limiter.giveBack(counter)));
    }
  }
}
