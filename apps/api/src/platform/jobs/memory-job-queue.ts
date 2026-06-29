import {
  assertJobId,
  backoffDelay,
  JobQueue,
  UnrecoverableJobError,
  type JobOptions,
  type JobProcessor,
  type QueueCounts,
} from './job-queue';

export interface MemoryJob {
  id: string;
  queue: string;
  name: string;
  data: unknown;
  options: JobOptions;
  attempt: number;
  /** Delay before each retry, so tests can check the backoff without waiting. */
  retryDelays: number[];
  error?: Error;
}

/**
 * Holds jobs until a test calls `drain()`. Payloads make a round trip through
 * JSON, as they do on Redis, so a Date in a payload fails here too.
 */
export class MemoryJobQueue extends JobQueue {
  readonly pending: MemoryJob[] = [];
  readonly completed: MemoryJob[] = [];
  readonly failed: MemoryJob[] = [];
  private readonly processors = new Map<string, JobProcessor>();
  private readonly seenIds = new Set<string>();
  private nextId = 1;

  async add<T>(queue: string, name: string, data: T, options: JobOptions = {}): Promise<void> {
    assertJobId(options.jobId);
    const id = options.jobId ?? String(this.nextId++);
    const key = `${queue}:${id}`;
    if (this.seenIds.has(key)) return;
    this.seenIds.add(key);
    this.pending.push({
      id,
      queue,
      name,
      data: JSON.parse(JSON.stringify(data ?? null)),
      options,
      attempt: 0,
      retryDelays: [],
    });
  }

  async start(processor: JobProcessor): Promise<void> {
    this.processors.set(processor.queue, processor);
  }

  /** Runs one tick of a scheduled processor. */
  async tick(queue: string): Promise<void> {
    await this.add(queue, 'tick', null);
  }

  /** Runs jobs, including the ones they add, until nothing is left. Ignores delays. */
  async drain(maxJobs = 1000): Promise<void> {
    for (let i = 0; i < maxJobs; i++) {
      const index = this.pending.findIndex((job) => this.processors.has(job.queue));
      if (index === -1) return;
      const [job] = this.pending.splice(index, 1);
      if (job) await this.run(job);
    }
    throw new Error(`Still busy after ${maxJobs} jobs`);
  }

  async counts(queue: string): Promise<QueueCounts> {
    const count = (jobs: MemoryJob[]) => jobs.filter((job) => job.queue === queue).length;
    return { waiting: count(this.pending), active: 0, delayed: 0, failed: count(this.failed) };
  }

  async close(): Promise<void> {
    this.pending.length = 0;
  }

  private async run(job: MemoryJob): Promise<void> {
    const processor = this.processors.get(job.queue);
    if (!processor) return;
    const maxAttempts = job.options.attempts ?? 1;
    job.attempt += 1;
    try {
      const { id, name, data, attempt } = job;
      await processor.handle({ id, name, data, attempt, maxAttempts });
      this.completed.push(job);
    } catch (error) {
      job.error = error as Error;
      if (error instanceof UnrecoverableJobError || job.attempt >= maxAttempts) {
        this.failed.push(job);
      } else {
        job.retryDelays.push(
          job.options.backoffMs ? backoffDelay(job.attempt, job.options.backoffMs) : 0,
        );
        this.pending.push(job);
      }
    }
  }
}
