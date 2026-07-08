import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { JobProcessor } from '../jobs/job-queue';
import { ProcessorRegistry } from '../jobs/processor-registry';

export const DAY_MS = 24 * 60 * 60 * 1000;

/** Small enough that no statement holds its locks for long. */
const BATCH_SIZE = 1000;

/** One table with rows that nobody needs after a while. */
export interface CleanupTask {
  readonly table: string;
  /** Deletes at most `limit` rows that are too old at `now`, and returns how many. */
  deleteBatch(now: Date, limit: number): Promise<number>;
}

/** Deletes old rows once a day. Modules register their own tables here from `onModuleInit`. */
@Injectable()
export class Housekeeping implements JobProcessor, OnModuleInit {
  readonly queue = 'housekeeping';
  readonly concurrency = 1;
  readonly everyMs = DAY_MS;
  private readonly logger = new Logger('Housekeeping');
  private readonly tasks: CleanupTask[] = [];

  constructor(private readonly processors: ProcessorRegistry) {}

  onModuleInit(): void {
    this.processors.register(this);
  }

  register(task: CleanupTask): void {
    this.tasks.push(task);
  }

  /** Nothing is lost when this fails halfway: the next run starts with what is left. */
  async handle(): Promise<void> {
    const now = new Date();
    const failed: string[] = [];
    for (const task of this.tasks) {
      const { table } = task;
      try {
        const deleted = await deleteAll(task, now);
        this.logger.log({ message: 'Deleted old rows', table, deleted });
      } catch (error) {
        // The other tables still get their turn.
        this.logger.error({ message: 'Could not delete old rows', table, error: String(error) });
        failed.push(table);
      }
    }
    // The job has to fail as well, so that it shows up in the queue health.
    if (failed.length > 0) throw new Error(`Could not delete old rows of ${failed.join(', ')}`);
  }
}

async function deleteAll(task: CleanupTask, now: Date): Promise<number> {
  let total = 0;
  let deleted: number;
  do {
    deleted = await task.deleteBatch(now, BATCH_SIZE);
    total += deleted;
  } while (deleted === BATCH_SIZE);
  return total;
}
