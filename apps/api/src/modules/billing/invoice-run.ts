import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { JobProcessor } from '../../platform/jobs/job-queue';
import { ProcessorRegistry } from '../../platform/jobs/processor-registry';
import { DAY_MS, monthOf } from './days';
import { InvoicesService } from './invoices.service';

/** Carriers report some deliveries late, so a month gets one more day before its invoices. */
const WAIT_FOR_LATE_REPORTS_MS = DAY_MS;

/**
 * Issues the monthly invoices and marks the ones that are overdue. It runs every hour and
 * nearly always finds nothing to do. So it does not matter when the worker was down, and a
 * customer whose invoice failed gets another try an hour later.
 */
@Injectable()
export class InvoiceRun implements JobProcessor, OnModuleInit {
  readonly queue = 'invoices';
  readonly concurrency = 1;
  readonly everyMs = 60 * 60 * 1000;
  private readonly logger = new Logger('InvoiceRun');

  constructor(
    private readonly processors: ProcessorRegistry,
    private readonly invoices: InvoicesService,
  ) {}

  onModuleInit(): void {
    this.processors.register(this);
  }

  handle(): Promise<void> {
    return this.run(new Date());
  }

  /** The last month that is over at `now`. Two runs at the same time are fine. */
  async run(now: Date): Promise<void> {
    const overdue = await this.invoices.markOverdue(now);

    const monthEnd = monthOf(new Date(now.getTime() - WAIT_FOR_LATE_REPORTS_MS));
    const customerIds = await this.invoices.customersToInvoice(monthEnd);
    let issued = 0;
    let failed = 0;
    for (const customerId of customerIds) {
      try {
        if (await this.invoices.issueMonth(customerId, monthEnd, now)) issued += 1;
      } catch (error) {
        // The other customers still get theirs.
        failed += 1;
        this.logger.error({
          message: 'Could not issue an invoice',
          customerId,
          error: String(error),
        });
      }
    }
    this.logger.log({ message: 'Invoice run', monthEnd, issued, overdue, failed });
    // The job has to fail as well, so that it shows up in the queue health.
    if (failed > 0)
      throw new Error(`Could not invoice ${failed} of ${customerIds.length} customers`);
  }
}
