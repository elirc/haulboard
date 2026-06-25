import type { DomainEventPayloads, DomainEventType } from '@haulboard/contracts';
import type { Prisma } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { correlationId } from '../http/correlation';
import type { Tx } from '../prisma/prisma.service';

export interface NewEvent<T extends DomainEventType> {
  type: T;
  aggregate: { type: string; id: string };
  customerId?: string | null;
  payload: DomainEventPayloads[T];
  occurredAt?: Date;
}

/** Writes domain events. Always pass the transaction that makes the change. See ADR 0003. */
@Injectable()
export class OutboxService {
  async publish<T extends DomainEventType>(tx: Tx, event: NewEvent<T>): Promise<void> {
    await tx.outboxEvent.create({
      data: {
        type: event.type,
        aggregateType: event.aggregate.type,
        aggregateId: event.aggregate.id,
        customerId: event.customerId ?? null,
        payload: event.payload as unknown as Prisma.InputJsonValue,
        occurredAt: event.occurredAt,
        correlationId: correlationId(),
      },
    });
  }
}
