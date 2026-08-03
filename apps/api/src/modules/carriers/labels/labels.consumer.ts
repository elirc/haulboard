import type { DomainEvent } from '@haulboard/contracts';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { JobQueue } from '../../../platform/jobs/job-queue';
import { EventConsumers, type EventConsumer } from '../../../platform/outbox/event-consumers';
import { PrismaService } from '../../../platform/prisma/prisma.service';
import { LegsService } from '../../shipments/legs.service';
import { CarriersService } from '../carriers.service';
import { LABEL_QUEUE, LABEL_TRIES, type LabelJob } from './label-jobs';

/**
 * Starts a job for each leg of the shipment. The job looks at the leg to see what has to
 * happen, so the order of the events does not matter, and a job too many does no harm.
 */
@Injectable()
export class LabelsConsumer implements EventConsumer, OnModuleInit {
  readonly name = 'carrier-labels';
  readonly events = ['shipment.booked', 'shipment.legs_changed', 'shipment.cancelled'] as const;

  constructor(
    private readonly consumers: EventConsumers,
    private readonly prisma: PrismaService,
    private readonly jobs: JobQueue,
    private readonly legs: LegsService,
    private readonly carriers: CarriersService,
  ) {}

  onModuleInit(): void {
    this.consumers.register(this);
  }

  /**
   * Not with `once()`: its marker would be saved before the jobs are in the queue. If we
   * stopped in between, nobody would ever buy the label. All of this can be repeated.
   */
  async handle({ id, aggregate, correlationId }: DomainEvent): Promise<void> {
    const legs = await this.legs.allOf(aggregate.id);
    const legIds = legs
      .filter(({ carrierId }) => this.carriers.adapterFor(carrierId) !== null)
      .map((leg) => leg.id);
    await this.prisma.client.carrierLabel.createMany({
      data: legIds.map((legId) => ({ legId })),
      skipDuplicates: true,
    });
    for (const legId of legIds) {
      const job: LabelJob = { legId, correlationId, checks: 0 };
      const jobId = `event-${id}-${legId}`;
      await this.jobs.add(LABEL_QUEUE, 'label', job, { ...LABEL_TRIES, jobId });
    }
  }
}
