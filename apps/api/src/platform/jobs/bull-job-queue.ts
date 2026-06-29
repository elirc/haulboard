import { Logger } from '@nestjs/common';
import { Queue, UnrecoverableError, Worker, type Job as BullJob } from 'bullmq';
import { Redis } from 'ioredis';
import { runWithCorrelation } from '../http/correlation';
import {
  assertJobId,
  backoffDelay,
  JobQueue,
  UnrecoverableJobError,
  type JobOptions,
  type JobProcessor,
  type QueueCounts,
} from './job-queue';

export class BullJobQueue extends JobQueue {
  private readonly logger = new Logger('Jobs');
  private readonly connection: Redis;
  private readonly queues = new Map<string, Queue>();
  private readonly workers: { worker: Worker; connection: Redis }[] = [];

  constructor(redisUrl: string) {
    super();
    // Adding a job fails quickly while Redis is down, so that a request does not hang.
    this.connection = new Redis(redisUrl, { maxRetriesPerRequest: 2 });
    this.connection.on('error', (error) => this.logger.error(`Redis: ${error.message}`));
  }

  async add<T>(queue: string, name: string, data: T, options: JobOptions = {}): Promise<void> {
    assertJobId(options.jobId);
    await this.queue(queue).add(name, data, {
      jobId: options.jobId,
      delay: options.delayMs,
      attempts: options.attempts ?? 1,
      backoff: options.backoffMs ? { type: 'custom', delay: options.backoffMs } : undefined,
      removeOnComplete: { age: 3600, count: 1000 },
      removeOnFail: { age: 7 * 24 * 3600 },
    });
  }

  async start(processor: JobProcessor): Promise<void> {
    const connection = this.connection.duplicate({ maxRetriesPerRequest: null });
    const worker = new Worker(
      processor.queue,
      async (job: BullJob) => {
        await runWithCorrelation(`job_${job.queueName}_${job.id}`, async () => {
          try {
            await processor.handle({
              id: job.id ?? '',
              name: job.name,
              data: job.data,
              attempt: job.attemptsMade + 1,
              maxAttempts: job.opts.attempts ?? 1,
            });
          } catch (error) {
            if (error instanceof UnrecoverableJobError) throw new UnrecoverableError(error.message);
            throw error;
          }
        });
      },
      {
        connection,
        concurrency: processor.concurrency ?? 5,
        settings: {
          backoffStrategy: (attemptsMade, _type, _error, job) => {
            const backoff = job?.opts.backoff;
            const base = typeof backoff === 'object' ? (backoff.delay ?? 1000) : 1000;
            return backoffDelay(attemptsMade, base);
          },
        },
      },
    );
    worker.on('failed', (job, error) => {
      const message = `${processor.queue}/${job?.name} try ${job?.attemptsMade}: ${error.message}`;
      if (job?.finishedOn) this.logger.error(`${message} (gave up, job ${job.id})`);
      else this.logger.warn(message);
    });
    worker.on('error', (error) => this.logger.error(`${processor.queue}: ${error.message}`));
    this.workers.push({ worker, connection });

    if (processor.everyMs) {
      await this.queue(processor.queue).upsertJobScheduler(
        `${processor.queue}-schedule`,
        { every: processor.everyMs },
        { name: 'tick', opts: { removeOnComplete: true, removeOnFail: { count: 50 } } },
      );
    }
  }

  async counts(queue: string): Promise<QueueCounts> {
    const c = await this.queue(queue).getJobCounts('waiting', 'active', 'delayed', 'failed');
    return {
      waiting: c.waiting ?? 0,
      active: c.active ?? 0,
      delayed: c.delayed ?? 0,
      failed: c.failed ?? 0,
    };
  }

  async close(): Promise<void> {
    // BullMQ leaves connections open that it did not create, so we close them.
    await Promise.all(this.workers.map(({ worker }) => worker.close()));
    await Promise.all([...this.queues.values()].map((queue) => queue.close()));
    for (const { connection } of this.workers) connection.disconnect();
    this.connection.disconnect();
  }

  private queue(name: string): Queue {
    let queue = this.queues.get(name);
    if (!queue) {
      queue = new Queue(name, { connection: this.connection });
      this.queues.set(name, queue);
    }
    return queue;
  }
}
