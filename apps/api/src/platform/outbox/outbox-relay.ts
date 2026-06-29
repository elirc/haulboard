import type { DomainEvent, DomainEventType } from '@haulboard/contracts';
import type { OutboxEvent } from '@haulboard/db';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/config';
import { JobQueue, type JobProcessor } from '../jobs/job-queue';
import { ProcessorRegistry } from '../jobs/processor-registry';
import { PrismaService } from '../prisma/prisma.service';
import { consumerQueue, EventConsumers } from './event-consumers';

const BATCH_SIZE = 200;

/** With a base of 2 seconds, the last try comes a little over an hour after the first. */
const CONSUMER_ATTEMPTS = 12;

/** Moves committed events from the outbox to one queue per consumer. */
@Injectable()
export class OutboxRelay implements JobProcessor, OnModuleInit {
  readonly queue = 'outbox-relay';
  readonly concurrency = 1;
  readonly everyMs: number;

  constructor(
    @Inject(APP_CONFIG) config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly jobs: JobQueue,
    private readonly consumers: EventConsumers,
    private readonly processors: ProcessorRegistry,
  ) {
    this.everyMs = config.OUTBOX_INTERVAL_MS;
  }

  onModuleInit(): void {
    this.processors.register(this);
  }

  async handle(): Promise<void> {
    while ((await this.relayBatch()) === BATCH_SIZE);
  }

  /** Returns the number of events moved. */
  async relayBatch(): Promise<number> {
    return this.prisma.transaction(async (tx) => {
      const ids = await tx.$queryRaw<{ id: bigint }[]>`
        SELECT id FROM outbox_events
        WHERE published_at IS NULL
        ORDER BY id
        LIMIT ${BATCH_SIZE}
        FOR UPDATE SKIP LOCKED`;
      if (ids.length === 0) return 0;

      const rows = await tx.outboxEvent.findMany({
        where: { id: { in: ids.map((row) => row.id) } },
        orderBy: { id: 'asc' },
      });
      for (const row of rows) {
        const event = toDomainEvent(row);
        for (const consumer of this.consumers.interestedIn(row.type)) {
          await this.jobs.add(consumerQueue(consumer), row.type, event, {
            jobId: `${consumer}-${row.id}`,
            attempts: CONSUMER_ATTEMPTS,
            backoffMs: 2000,
          });
        }
      }
      await tx.outboxEvent.updateMany({
        where: { id: { in: rows.map((row) => row.id) } },
        data: { publishedAt: new Date() },
      });
      return rows.length;
    });
  }
}

function toDomainEvent(row: OutboxEvent): DomainEvent {
  return {
    id: row.id.toString(),
    publicId: row.publicId,
    type: row.type as DomainEventType,
    version: row.version,
    occurredAt: row.occurredAt.toISOString(),
    customerId: row.customerId,
    aggregate: { type: row.aggregateType, id: row.aggregateId },
    correlationId: row.correlationId,
    payload: row.payload as unknown as DomainEvent['payload'],
  };
}
