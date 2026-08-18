import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { JobProcessor } from '../../../platform/jobs/job-queue';
import { ProcessorRegistry } from '../../../platform/jobs/processor-registry';
import { EstimatesService } from './estimates.service';

/** A day that is missed does no harm: the medians of the day before go on working. */
@Injectable()
export class RecountJob implements JobProcessor, OnModuleInit {
  readonly queue = 'delivery-estimates';
  readonly concurrency = 1;
  readonly everyMs = 24 * 60 * 60 * 1000;

  constructor(
    private readonly processors: ProcessorRegistry,
    private readonly estimates: EstimatesService,
  ) {}

  onModuleInit(): void {
    this.processors.register(this);
  }

  handle(): Promise<void> {
    return this.estimates.recount();
  }
}
