import { Logger, type OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';
import { RateLimiter, type RateLimit, type RateLimitResult } from './rate-limiter';

/** Scripts run as one step, so a counter never exists without its expiry time. */
const HIT = `
  local used = tonumber(redis.call('GET', KEYS[1]) or '0')
  local allowed = 0
  if used < tonumber(ARGV[1]) then
    used = redis.call('INCR', KEYS[1])
    if used == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[2]) end
    allowed = 1
  end
  return { allowed, used, redis.call('PTTL', KEYS[1]) }`;

const GIVE_BACK = `
  local used = tonumber(redis.call('GET', KEYS[1]) or '0')
  if used > 1 then redis.call('DECR', KEYS[1]) end
  if used == 1 then redis.call('DEL', KEYS[1]) end
  return used`;

const redisKey = (key: string) => `rate-limit:${key}`;

/**
 * Counters shared by every API process. While Redis is down, every hit is allowed:
 * nobody can sign in otherwise, and the limits only slow an attacker down.
 */
export class RedisRateLimiter extends RateLimiter implements OnApplicationShutdown {
  private readonly logger = new Logger('RateLimiter');
  private readonly redis: Redis;

  constructor(redisUrl: string) {
    super();
    // A request waits for the answer, so give up quickly. The worker never connects.
    this.redis = new Redis(redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      commandTimeout: 500,
    });
    this.redis.on('error', (error) => this.logger.error(`Redis: ${error.message}`));
  }

  async hit(key: string, { limit, windowMs }: RateLimit): Promise<RateLimitResult> {
    try {
      const answer = await this.redis.eval(HIT, 1, redisKey(key), limit, windowMs);
      const [allowed, used, resetMs] = answer as [number, number, number];
      return { allowed: allowed === 1, remaining: Math.max(0, limit - used), resetMs };
    } catch (error) {
      this.logger.error(`Not limiting, Redis does not answer: ${(error as Error).message}`);
      return { allowed: true, remaining: limit, resetMs: windowMs };
    }
  }

  async giveBack(key: string): Promise<void> {
    try {
      await this.redis.eval(GIVE_BACK, 1, redisKey(key));
    } catch (error) {
      this.logger.error(`Could not give a hit back: ${(error as Error).message}`);
    }
  }

  onApplicationShutdown(): void {
    this.redis.disconnect();
  }
}
