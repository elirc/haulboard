import { randomUUID } from 'node:crypto';
import { BullJobQueue } from '../../src/platform/jobs/bull-job-queue';
import { UnrecoverableJobError, type Job } from '../../src/platform/jobs/job-queue';

/** Needs a real Redis. CI sets TEST_REDIS_URL; without it these tests are skipped. */
const redisUrl = process.env.TEST_REDIS_URL;
const describeWithRedis = redisUrl ? describe : describe.skip;

describeWithRedis('BullJobQueue on Redis', () => {
  let jobs: BullJobQueue;
  beforeEach(() => {
    jobs = new BullJobQueue(redisUrl!);
  });
  afterEach(() => jobs.close());

  const until = async (condition: () => boolean | Promise<boolean>) => {
    const deadline = Date.now() + 10_000;
    while (!(await condition())) {
      if (Date.now() > deadline) throw new Error('Timed out');
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  };

  it('retries with growing delays and then succeeds', async () => {
    const queue = `test-${randomUUID()}`;
    const times: number[] = [];
    await jobs.start({
      queue,
      handle: async (job: Job) => {
        times.push(Date.now());
        if (job.attempt < 3) throw new Error('not yet');
      },
    });
    await jobs.add(queue, 'work', { n: 1 }, { attempts: 3, backoffMs: 100 });
    await until(() => times.length === 3);

    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(95);
    expect(times[2]! - times[1]!).toBeGreaterThanOrEqual(190);
  });

  it('does not retry an unrecoverable error', async () => {
    const queue = `test-${randomUUID()}`;
    let calls = 0;
    await jobs.start({
      queue,
      handle: async () => {
        calls += 1;
        throw new UnrecoverableJobError('bad input');
      },
    });
    await jobs.add(queue, 'work', {}, { attempts: 5, backoffMs: 10 });
    await until(async () => (await jobs.counts(queue)).failed === 1);
    expect(calls).toBe(1);
  });
});
