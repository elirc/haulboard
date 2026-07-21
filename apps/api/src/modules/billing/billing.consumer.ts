import type { DomainEvent, DomainEventPayloads } from '@haulboard/contracts';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { EventConsumers, type EventConsumer } from '../../platform/outbox/event-consumers';
import type { NewCharge } from './charges.repository';
import { ChargesService } from './charges.service';

/** Creates the charges that follow from what happened to a shipment. */
@Injectable()
export class BillingConsumer implements EventConsumer, OnModuleInit {
  readonly name = 'billing';
  readonly events = ['shipment.delivered', 'shipment.cancelled'] as const;

  constructor(
    private readonly consumers: EventConsumers,
    private readonly charges: ChargesService,
  ) {}

  onModuleInit(): void {
    this.consumers.register(this);
  }

  async handle(event: DomainEvent): Promise<void> {
    // Read and price first, so that the transaction only has to write.
    const charges = await this.chargesFor(event);
    // `once` stops the same event from counting twice. A second delivery is another event,
    // and the unique index stops that one.
    await this.consumers.once(this.name, event, (tx) => this.charges.addOnce(charges, tx));
  }

  private chargesFor(event: DomainEvent): Promise<NewCharge[]> {
    const shipmentId = event.aggregate.id;
    if (event.type === 'shipment.delivered') return this.charges.forDelivery(shipmentId);
    const { cancelledBy } = event.payload as DomainEventPayloads['shipment.cancelled'];
    return this.charges.forCancellation(shipmentId, cancelledBy);
  }
}
