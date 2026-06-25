import { Injectable } from '@nestjs/common';
import { JobQueue, type JobProcessor } from './job-queue';

/**
 * Modules register processors here from `onModuleInit`. Only the worker process
 * starts them, so the API never runs jobs by accident.
 */
@Injectable()
export class ProcessorRegistry {
  private readonly processors = new Map<string, JobProcessor>();

  constructor(private readonly jobs: JobQueue) {}

  register(processor: JobProcessor): void {
    if (this.processors.has(processor.queue)) {
      throw new Error(`Two processors for queue "${processor.queue}"`);
    }
    this.processors.set(processor.queue, processor);
  }

  queues(): string[] {
    return [...this.processors.keys()].sort();
  }

  async startAll(): Promise<void> {
    for (const processor of this.processors.values()) await this.jobs.start(processor);
  }
}
