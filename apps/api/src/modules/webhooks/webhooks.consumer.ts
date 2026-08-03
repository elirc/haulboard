import { WEBHOOK_EVENT_TYPES, type DomainEvent } from '@haulboard/contracts';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { EventConsumers, type EventConsumer } from '../../platform/outbox/event-consumers';
import { webhookBody, type WebhookEvent } from './webhook-body';

/** Writes one delivery for each webhook that wants the event. `WebhookSender` sends them. */
@Injectable()
export class WebhooksConsumer implements EventConsumer, OnModuleInit {
  readonly name = 'webhooks';
  readonly events = WEBHOOK_EVENT_TYPES;

  constructor(private readonly consumers: EventConsumers) {}

  onModuleInit(): void {
    this.consumers.register(this);
  }

  async handle(event: DomainEvent): Promise<void> {
    const { customerId, publicId, type, correlationId } = event;
    if (!customerId) return;
    await this.consumers.once(this.name, event, async (tx) => {
      const subscriptions = await tx.webhookSubscription.findMany({
        where: { customerId, status: 'active', eventTypes: { has: type } },
        select: { id: true },
      });
      if (subscriptions.length === 0) return;
      const body = webhookBody(event as WebhookEvent);
      await tx.webhookDelivery.createMany({
        data: subscriptions.map(({ id }) => ({
          subscriptionId: id,
          customerId,
          eventId: publicId,
          eventType: type,
          body,
          correlationId,
        })),
      });
    });
  }
}
