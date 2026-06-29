import type { DomainEvent, DomainEventType } from '@haulboard/contracts';
import { Injectable } from '@nestjs/common';
import { runWithCorrelation } from '../http/correlation';
import type { Job } from '../jobs/job-queue';
import { ProcessorRegistry } from '../jobs/processor-registry';
import { PrismaService, type Tx } from '../prisma/prisma.service';

export interface EventConsumer {
  /** Part of the queue name and of the idempotency key. Do not rename it lightly. */
  readonly name: string;
  readonly events: readonly DomainEventType[];
  readonly concurrency?: number;
  handle(event: DomainEvent): Promise<void>;
}

export const consumerQueue = (consumer: string): string => `events.${consumer}`;

/** Modules register their consumers here from `onModuleInit`. */
@Injectable()
export class EventConsumers {
  private readonly consumers: EventConsumer[] = [];

  constructor(
    private readonly processors: ProcessorRegistry,
    private readonly prisma: PrismaService,
  ) {}

  register(consumer: EventConsumer): void {
    this.consumers.push(consumer);
    this.processors.register({
      queue: consumerQueue(consumer.name),
      concurrency: consumer.concurrency,
      handle: (job: Job) => {
        const event = job.data as DomainEvent;
        // Logs of the consumer carry the id of the request that caused the event.
        return event.correlationId
          ? runWithCorrelation(event.correlationId, () => consumer.handle(event))
          : consumer.handle(event);
      },
    });
  }

  interestedIn(type: string): string[] {
    return this.consumers
      .filter((consumer) => (consumer.events as readonly string[]).includes(type))
      .map((consumer) => consumer.name);
  }

  /**
   * Runs `work` once per consumer and event, however often the event arrives. The
   * marker and the work share a transaction, so a failure leaves no marker behind.
   * Returns false when the event was already handled.
   */
  async once(consumer: string, event: DomainEvent, work: (tx: Tx) => Promise<void>) {
    return this.prisma.transaction(async (tx) => {
      const { count } = await tx.processedEvent.createMany({
        data: [{ consumer, eventId: BigInt(event.id) }],
        skipDuplicates: true,
      });
      if (count === 0) return false;
      await work(tx);
      return true;
    });
  }
}
