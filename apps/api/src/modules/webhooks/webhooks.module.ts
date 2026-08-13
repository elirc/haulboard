import { Module } from '@nestjs/common';
import { CustomersModule } from '../customers/customers.module';
import { IdentityModule } from '../identity/identity.module';
import { MessagesModule } from '../messages/messages.module';
import { DeadLettersController } from './dead-letters.controller';
import { DeadLettersService } from './dead-letters.service';
import { WebhookDeliveriesService } from './deliveries.service';
import { WebhookSubscriptionsService } from './subscriptions.service';
import { WebhookCleanup } from './webhook-cleanup';
import { WebhookHealth } from './webhook-health';
import { WebhookSender } from './webhook-sender';
import { WebhookTargets } from './webhook-targets';
import { WebhooksConsumer } from './webhooks.consumer';
import { WebhooksController } from './webhooks.controller';

@Module({
  imports: [CustomersModule, IdentityModule, MessagesModule],
  controllers: [WebhooksController, DeadLettersController],
  providers: [
    WebhookSubscriptionsService,
    WebhookDeliveriesService,
    DeadLettersService,
    WebhookTargets,
    WebhookHealth,
    WebhooksConsumer,
    WebhookSender,
    WebhookCleanup,
  ],
})
export class WebhooksModule {}
