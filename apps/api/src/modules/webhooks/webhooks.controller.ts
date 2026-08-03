import {
  createWebhookSchema,
  listWebhookDeliveriesQuerySchema,
  listWebhooksQuerySchema,
  rotateWebhookSecretSchema,
  updateWebhookSchema,
  type CreateWebhookInput,
  type ListWebhookDeliveriesQuery,
  type ListWebhooksQuery,
  type Page,
  type RotateWebhookSecretInput,
  type UpdateWebhookInput,
  type Webhook,
  type WebhookDelivery,
  type WebhookWithSecret,
} from '@haulboard/contracts';
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth, Roles } from '../../platform/auth/decorators';
import { IdPipe } from '../../platform/http/id.pipe';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { WebhookDeliveriesService } from './deliveries.service';
import { WebhookSubscriptionsService } from './subscriptions.service';

const webhookParam = new IdPipe('Webhook');

@Roles('customer')
@Controller('api/webhooks')
export class WebhooksController {
  constructor(
    private readonly subscriptions: WebhookSubscriptionsService,
    private readonly deliveries: WebhookDeliveriesService,
  ) {}

  @Get()
  list(
    @Auth() auth: AuthContext,
    @Query(new ZodPipe(listWebhooksQuerySchema)) query: ListWebhooksQuery,
  ): Promise<Page<Webhook>> {
    return this.subscriptions.list(auth, query);
  }

  @Post()
  create(
    @Auth() auth: AuthContext,
    @Body(new ZodPipe(createWebhookSchema)) input: CreateWebhookInput,
  ): Promise<WebhookWithSecret> {
    return this.subscriptions.create(auth, input);
  }

  @Get(':id')
  get(@Auth() auth: AuthContext, @Param('id', webhookParam) id: string): Promise<Webhook> {
    return this.subscriptions.get(auth, id);
  }

  @Patch(':id')
  update(
    @Auth() auth: AuthContext,
    @Param('id', webhookParam) id: string,
    @Body(new ZodPipe(updateWebhookSchema)) input: UpdateWebhookInput,
  ): Promise<Webhook> {
    return this.subscriptions.update(auth, id, input);
  }

  @Delete(':id')
  @HttpCode(204)
  delete(@Auth() auth: AuthContext, @Param('id', webhookParam) id: string): Promise<void> {
    return this.subscriptions.delete(auth, id);
  }

  @Post(':id/rotate-secret')
  @HttpCode(200)
  rotateSecret(
    @Auth() auth: AuthContext,
    @Param('id', webhookParam) id: string,
    @Body(new ZodPipe(rotateWebhookSecretSchema)) input: RotateWebhookSecretInput,
  ): Promise<WebhookWithSecret> {
    return this.subscriptions.rotateSecret(auth, id, input);
  }

  /** The answer is a queued delivery. Its result is in the list of deliveries a moment later. */
  @Post(':id/test')
  @HttpCode(202)
  sendTest(
    @Auth() auth: AuthContext,
    @Param('id', webhookParam) id: string,
  ): Promise<WebhookDelivery> {
    return this.deliveries.sendTest(auth, id);
  }

  @Get(':id/deliveries')
  listDeliveries(
    @Auth() auth: AuthContext,
    @Param('id', webhookParam) id: string,
    @Query(new ZodPipe(listWebhookDeliveriesQuerySchema)) query: ListWebhookDeliveriesQuery,
  ): Promise<Page<WebhookDelivery>> {
    return this.deliveries.list(auth, id, query);
  }
}
