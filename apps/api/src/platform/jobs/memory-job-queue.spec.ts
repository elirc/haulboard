import { backoffDelay, UnrecoverableJobError, type Job } from './job-queue';
import { MemoryJobQueue } from './memory-job-queue';

describe('MemoryJobQueue', () => {
  it('retries until the job succeeds', async () => {
    const jobs = new MemoryJobQueue();
    const attempts: number[] = [];
    await jobs.start({
      queue: 'q',
      handle: async (job: Job) => {
        attempts.push(job.attempt);
        if (job.attempt < 3) throw new Error('not yet');
      },
    });
    await jobs.add('q', 'work', {}, { attempts: 5, backoffMs: 1000 });
    await jobs.drain();

    expect(attempts).toEqual([1, 2, 3]);
    expect(jobs.completed).toHaveLength(1);
    const [first, second] = jobs.completed[0]!.retryDelays;
    expect(first).toBeGreaterThanOrEqual(1000);
    expect(second).toBeGreaterThanOrEqual(2000);
  });

  it('gives up at once on an unrecoverable error', async () => {
    const jobs = new MemoryJobQueue();
    const handle = jest.fn().mockRejectedValue(new UnrecoverableJobError('bad input'));
    await jobs.start({ queue: 'q', handle });
    await jobs.add('q', 'work', {}, { attempts: 5 });
    await jobs.drain();

    expect(handle).toHaveBeenCalledTimes(1);
    expect(jobs.failed).toHaveLength(1);
  });

  it('ignores a second job with the same id', async () => {
    const jobs = new MemoryJobQueue();
    const handle = jest.fn().mockResolvedValue(undefined);
    await jobs.start({ queue: 'q', handle });
    await jobs.add('q', 'work', { n: 1 }, { jobId: 'a' });
    await jobs.add('q', 'work', { n: 2 }, { jobId: 'a' });
    await jobs.drain();

    expect(handle).toHaveBeenCalledTimes(1);
  });
});

describe('job ids', () => {
  it.each(['42', 'a:b', ''])('refuses %p, as BullMQ does', async (jobId) => {
    await expect(new MemoryJobQueue().add('q', 'work', {}, { jobId })).rejects.toThrow('Job id');
  });
});

describe('backoffDelay', () => {
  it('doubles each time and adds at most 20% jitter', () => {
    expect(backoffDelay(1, 1000, () => 0)).toBe(1000);
    expect(backoffDelay(4, 1000, () => 0)).toBe(8000);
    expect(backoffDelay(1, 1000, () => 1)).toBe(1200);
  });
});
