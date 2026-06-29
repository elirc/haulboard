import { randomUUID } from 'node:crypto';
import { MemoryRateLimiter } from '../../src/platform/rate-limit/memory-rate-limiter';
import type { RateLimiter } from '../../src/platform/rate-limit/rate-limiter';
import { RedisRateLimiter } from '../../src/platform/rate-limit/redis-rate-limiter';

/** Needs a real Redis. CI sets TEST_REDIS_URL; without it only the memory version runs. */
const redisUrl = process.env.TEST_REDIS_URL;
const redis = redisUrl ? new RedisRateLimiter(redisUrl) : null;
const limiters: [string, RateLimiter][] = [['memory', new MemoryRateLimiter()]];
if (redis) limiters.push(['Redis', redis]);

afterAll(() => redis?.onApplicationShutdown());

describe.each(limiters)('rate limiter (%s)', (_name, limiter) => {
  const rule = { limit: 3, windowMs: 60_000 };

  it('allows the limit exactly, even when all hits come at once', async () => {
    const key = randomUUID();
    const results = await Promise.all(Array.from({ length: 10 }, () => limiter.hit(key, rule)));
    expect(results.filter((result) => result.allowed)).toHaveLength(3);
    expect((await limiter.hit(randomUUID(), rule)).allowed).toBe(true);
  });

  it('starts again when the window ends, and refused hits do not make it longer', async () => {
    const key = randomUUID();
    const short = { limit: 1, windowMs: 300 };
    await limiter.hit(key, short);
    const refused = await limiter.hit(key, short);
    expect(refused).toMatchObject({ allowed: false, remaining: 0 });
    expect(refused.resetMs).toBeGreaterThan(0);
    expect(refused.resetMs).toBeLessThanOrEqual(300);

    await new Promise((resolve) => setTimeout(resolve, refused.resetMs + 50));
    expect((await limiter.hit(key, short)).allowed).toBe(true);
  });

  it('forgets a hit that is given back', async () => {
    const key = randomUUID();
    for (let i = 0; i < 5; i++) {
      expect((await limiter.hit(key, rule)).remaining).toBe(2);
      await limiter.giveBack(key);
    }
    await limiter.giveBack(key);
    expect((await limiter.hit(key, rule)).remaining).toBe(2);
  });
});

it('lets calls through, soon, while Redis is down', async () => {
  const limiter = new RedisRateLimiter('redis://127.0.0.1:1');
  const start = Date.now();
  expect((await limiter.hit('any', { limit: 1, windowMs: 1000 })).allowed).toBe(true);
  await limiter.giveBack('any');
  expect(Date.now() - start).toBeLessThan(3000);
  limiter.onApplicationShutdown();
});
