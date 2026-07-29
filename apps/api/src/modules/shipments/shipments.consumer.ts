import type { DomainEvent, DomainEventPayloads } from '@haulboard/contracts';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { systemContext } from '../../platform/auth/auth-context';
import { EventConsumers, type EventConsumer } from '../../platform/outbox/event-consumers';
import { ShipmentStatusService } from './shipment-status.service';

/** Moves shipments along when other modules report something. */
@Injectable()
export class ShipmentsConsumer implements EventConsumer, OnModuleInit {
  readonly name = 'shipments';
  readonly events = ['tracking.event_recorded'] as const;

  constructor(
    private readonly consumers: EventConsumers,
    private readonly status: ShipmentStatusService,
  ) {}

  onModuleInit(): void {
    this.consumers.register(this);
  }

  async handle(event: DomainEvent): Promise<void> {
    const payload = event.payload as DomainEventPayloads['tracking.event_recorded'];
    const { legId, carrierId, status, description, occurredAt } = payload;
    // Some events are only for the timeline.
    if (!legId || !status) return;

    await this.consumers.once(this.name, event, async (tx) => {
      await this.status.recordLegStatus(tx, systemContext('tracking'), {
        legId,
        status,
        source: `carrier:${carrierId}`,
        occurredAt: new Date(occurredAt),
        // Customers read it, so it is our sentence and not the carrier's code.
        reason: status === 'exception' ? description : null,
      });
    });
  }
}
