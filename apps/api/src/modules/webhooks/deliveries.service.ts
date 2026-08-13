import {
  WEBHOOK_TEST_TYPE,
  type ListWebhookDeliveriesQuery,
  type Page,
  type WebhookBody,
  type WebhookDelivery,
} from '@haulboard/contracts';
import type { WebhookDelivery as WebhookDeliveryRow } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../platform/auth/auth-context';
import { scopeToTenant } from '../../platform/auth/tenant';
import { RateLimitedError } from '../../platform/http/errors';
import { correlationId } from '../../platform/http/correlation';
import { afterCursor, toPage } from '../../platform/http/pagination';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { RateLimiter } from '../../platform/rate-limit/rate-limiter';
import { WebhookSubscriptionsService } from './subscriptions.service';

/** Per account. Enough to try things out, too little to bother somebody else's server with. */
const TEST_LIMIT = { limit: 10, windowMs: 60_000 };

@Injectable()
export class WebhookDeliveriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limiter: RateLimiter,
    private readonly subscriptions: WebhookSubscriptionsService,
  ) {}

  async list(
    auth: AuthContext,
    webhookId: string,
    { status, cursor, limit }: ListWebhookDeliveriesQuery,
  ): Promise<Page<WebhookDelivery>> {
    const { id: subscriptionId } = await this.subscriptions.get(auth, webhookId);
    const rows = await this.prisma.client.webhookDelivery.findMany({
      where: scopeToTenant(auth, { subscriptionId, status, ...afterCursor(cursor) }),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const { items, nextCursor } = toPage(rows, limit);
    return { items: items.map(toDelivery), nextCursor };
  }

  /**
   * Queues a test. It takes the same way as the real ones, so it proves the same. It also
   * goes out while the webhook is off: people want to try a fix before they turn it on.
   */
  async sendTest(auth: AuthContext, webhookId: string): Promise<WebhookDelivery> {
    const { id: subscriptionId, customerId } = await this.subscriptions.get(auth, webhookId);
    const { allowed, resetMs } = await this.limiter.hit(`webhook-test:${customerId}`, TEST_LIMIT);
    if (!allowed) throw new RateLimitedError(Math.ceil(resetMs / 1000));

    const body: WebhookBody<typeof WEBHOOK_TEST_TYPE> = {
      id: randomUUID(),
      type: WEBHOOK_TEST_TYPE,
      createdAt: new Date().toISOString(),
      data: { message: 'A test from Haulboard' },
    };
    const row = await this.prisma.client.webhookDelivery.create({
      data: {
        subscriptionId,
        customerId,
        eventId: body.id,
        eventType: body.type,
        body: JSON.stringify(body),
        correlationId: correlationId(),
      },
    });
    return toDelivery(row);
  }
}

export function toDelivery(row: WebhookDeliveryRow): WebhookDelivery {
  return {
    id: row.id,
    eventId: row.eventId,
    eventType: row.eventType as WebhookDelivery['eventType'],
    status: row.status,
    attempts: row.attempts,
    nextTryAt: row.status === 'queued' ? row.nextTryAt.toISOString() : null,
    responseStatus: row.responseStatus,
    responseBody: row.responseBody,
    lastError: row.lastError,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
    deliveredAt: row.deliveredAt?.toISOString() ?? null,
  };
}
