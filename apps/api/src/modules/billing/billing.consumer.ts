import type { DomainEvent, DomainEventPayloads } from '@haulboard/contracts';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { systemContext } from '../../platform/auth/auth-context';
import { EventConsumers, type EventConsumer } from '../../platform/outbox/event-consumers';
import { CustomersService } from '../customers/customers.service';
import type { NewCharge } from './charges.repository';
import { ChargesService } from './charges.service';
import { InvoicesService } from './invoices.service';

const BILLING = systemContext('billing');

/**
 * Creates the charges that follow from what happened to a shipment, and after a delivery the
 * invoice, for customers who do not want to wait for the end of the month.
 */
@Injectable()
export class BillingConsumer implements EventConsumer, OnModuleInit {
  readonly name = 'billing';
  readonly events = ['shipment.delivered', 'shipment.cancelled'] as const;

  constructor(
    private readonly consumers: EventConsumers,
    private readonly charges: ChargesService,
    private readonly invoices: InvoicesService,
    private readonly customers: CustomersService,
  ) {}

  onModuleInit(): void {
    this.consumers.register(this);
  }

  async handle(event: DomainEvent): Promise<void> {
    // Read and price first, so that the transaction only has to write.
    const charges = await this.chargesFor(event);
    const delivery = event.type === 'shipment.delivered' ? charges[0] : undefined;
    const customer = delivery && (await this.customers.get(BILLING, delivery.customerId));

    // `once` stops the same event from counting twice. A second delivery is another event,
    // and the unique index stops that one.
    await this.consumers.once(this.name, event, async (tx) => {
      await this.charges.addOnce(charges, tx);
      if (delivery && customer?.billingCycle === 'per_delivery') {
        await this.invoices.issueForDelivery(customer, delivery.incurredAt, tx);
      }
    });
  }

  private chargesFor(event: DomainEvent): Promise<NewCharge[]> {
    const shipmentId = event.aggregate.id;
    if (event.type === 'shipment.delivered') return this.charges.forDelivery(shipmentId);
    const { cancelledBy } = event.payload as DomainEventPayloads['shipment.cancelled'];
    return this.charges.forCancellation(shipmentId, cancelledBy);
  }
}
