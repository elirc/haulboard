export interface JobOptions {
  /**
   * A second job with the same id is ignored while the queue remembers the first:
   * up to an hour after it succeeded and 7 days after it failed for good. Not a
   * plain number, and no ":" (BullMQ refuses both).
   */
  jobId?: string;
  delayMs?: number;
  /** Total tries, including the first. Default 1. */
  attempts?: number;
  /** Wait before retry n is `backoffMs * 2^(n-1)`, plus up to 20% jitter. */
  backoffMs?: number;
}

export interface Job<T = unknown> {
  id: string;
  name: string;
  data: T;
  /** 1 on the first try. */
  attempt: number;
  maxAttempts: number;
}

export interface QueueCounts {
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
}

export interface JobProcessor<T = unknown> {
  readonly queue: string;
  readonly concurrency?: number;
  /** Set to run on a schedule as well. */
  readonly everyMs?: number;
  handle(job: Job<T>): Promise<void>;
}

/** The only way the rest of the code touches a queue. */
export abstract class JobQueue {
  abstract add<T>(queue: string, name: string, data: T, options?: JobOptions): Promise<void>;
  abstract start(processor: JobProcessor): Promise<void>;
  abstract counts(queue: string): Promise<QueueCounts>;
  abstract close(): Promise<void>;
}

/** Throw from a handler when trying again cannot help. */
export class UnrecoverableJobError extends Error {
  override readonly name = 'UnrecoverableJobError';
}

export function assertJobId(jobId: string | undefined): void {
  if (jobId !== undefined && (/^\d+$/.test(jobId) || jobId.includes(':') || jobId === '')) {
    throw new Error(`Job id "${jobId}" must not be a number or contain ":"`);
  }
}

export function backoffDelay(attemptsMade: number, baseMs: number, random = Math.random): number {
  const delay = baseMs * 2 ** Math.max(0, attemptsMade - 1);
  return Math.round(delay * (1 + random() * 0.2));
}
