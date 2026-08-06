import type {
  CreateWebhookInput,
  ListWebhooksQuery,
  Page,
  RotateWebhookSecretInput,
  UpdateWebhookInput,
  Webhook,
  WebhookEventType,
  WebhookWithSecret,
} from '@haulboard/contracts';
import type { WebhookSubscription } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { AuditService } from '../../platform/audit/audit.service';
import type { AuthContext } from '../../platform/auth/auth-context';
import { customerForWrite, scopeToTenant } from '../../platform/auth/tenant';
import { ConflictError, NotFoundError } from '../../platform/http/errors';
import { afterCursor, toPage } from '../../platform/http/pagination';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { CustomersService } from '../customers/customers.service';
import { newSecret } from './signature';
import { WebhookTargets } from './webhook-targets';

/** Every event is sent once for each of them. */
const MAX_PER_CUSTOMER = 20;

const OLD_SECRET_MS = 24 * 60 * 60 * 1000;

const OFF_NOTICE =
  'Events that happen while this webhook is off are not sent, also not later. What was already waiting is sent when you turn it on again.';

@Injectable()
export class WebhookSubscriptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly customers: CustomersService,
    private readonly targets: WebhookTargets,
  ) {}

  async create(
    auth: AuthContext,
    { customerId: requested, ...input }: CreateWebhookInput,
  ): Promise<WebhookWithSecret> {
    const customerId = customerForWrite(auth, requested);
    await this.customers.get(auth, customerId);
    // Asks a name server, so not inside the transaction.
    await this.targets.assertAllowed(input.url);

    const row = await this.prisma.transaction(async (tx) => {
      const count = await tx.webhookSubscription.count({ where: { customerId } });
      if (count >= MAX_PER_CUSTOMER) {
        const message = `An account can have ${MAX_PER_CUSTOMER} webhooks. Delete one first`;
        throw new ConflictError(message, 'too_many_webhooks');
      }
      const created = await tx.webhookSubscription.create({
        data: { ...input, customerId, secret: newSecret() },
      });
      await this.record(tx, auth, 'webhook.created', created);
      return created;
    });
    return { ...toWebhook(row), secret: row.secret };
  }

  async list(
    auth: AuthContext,
    { customerId, cursor, limit }: ListWebhooksQuery,
  ): Promise<Page<Webhook>> {
    const rows = await this.prisma.client.webhookSubscription.findMany({
      where: scopeToTenant(auth, { customerId, ...afterCursor(cursor) }),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const { items, nextCursor } = toPage(rows, limit);
    return { items: items.map(toWebhook), nextCursor };
  }

  async get(auth: AuthContext, id: string): Promise<Webhook> {
    return toWebhook(await this.find(auth, id));
  }

  /** What still waits goes to the new address, and continues when the webhook is on again. */
  async update(auth: AuthContext, id: string, input: UpdateWebhookInput): Promise<Webhook> {
    const before = await this.find(auth, id);
    if (input.url !== undefined && input.url !== before.url) {
      await this.targets.assertAllowed(input.url);
    }
    // Otherwise the next failed try would disable it again.
    const freshStart = input.status === 'active' ? { failedTries: 0, failingSince: null } : {};
    const row = await this.prisma.transaction(async (tx) => {
      const updated = await tx.webhookSubscription.update({
        where: scopeToTenant(auth, { id }),
        data: { ...input, ...freshStart },
      });
      await this.record(tx, auth, 'webhook.updated', updated);
      return updated;
    });
    return toWebhook(row);
  }

  /**
   * Refuses while an old secret still counts. Otherwise a second click would drop the one
   * that the receiver is using, and every delivery would fail.
   */
  async rotateSecret(
    auth: AuthContext,
    id: string,
    { dropOld }: RotateWebhookSecretInput,
  ): Promise<WebhookWithSecret> {
    const { secret: oldSecret } = await this.find(auth, id);
    const oldIsGone = [{ previousSecretUntil: null }, { previousSecretUntil: { lte: new Date() } }];
    const row = await this.prisma.transaction(async (tx) => {
      // Both conditions are part of the update, so of two clicks at once only one counts.
      const [updated] = await tx.webhookSubscription.updateManyAndReturn({
        where: scopeToTenant(auth, {
          id,
          secret: oldSecret,
          ...(!dropOld && { OR: oldIsGone }),
        }),
        data: {
          secret: newSecret(),
          previousSecret: dropOld ? null : oldSecret,
          previousSecretUntil: dropOld ? null : new Date(Date.now() + OLD_SECRET_MS),
        },
      });
      if (!updated) {
        const message =
          'The secret was changed less than 24 hours ago, and the one before it still works. Wait, or choose to drop the old one now';
        throw new ConflictError(message, 'secret_just_changed');
      }
      await this.record(tx, auth, 'webhook.secret_rotated', updated, { dropOld });
      return updated;
    });
    return { ...toWebhook(row), secret: row.secret };
  }

  /** The deliveries go with it. */
  async delete(auth: AuthContext, id: string): Promise<void> {
    const row = await this.find(auth, id);
    await this.prisma.transaction(async (tx) => {
      const { count } = await tx.webhookSubscription.deleteMany({
        where: scopeToTenant(auth, { id }),
      });
      if (count === 0) throw new NotFoundError('Webhook');
      await this.record(tx, auth, 'webhook.deleted', row);
    });
  }

  private async find(auth: AuthContext, id: string): Promise<WebhookSubscription> {
    const where = scopeToTenant(auth, { id });
    const row = await this.prisma.client.webhookSubscription.findFirst({ where });
    if (!row) throw new NotFoundError('Webhook');
    return row;
  }

  /** Only the host, because a path or a query often holds a token of the receiver. */
  private record(
    tx: Tx,
    auth: AuthContext,
    action: string,
    { id, customerId, url, eventTypes, status }: WebhookSubscription,
    more: Record<string, unknown> = {},
  ): Promise<void> {
    const details = { host: new URL(url).host, eventTypes, status, ...more };
    const entity = { type: 'webhook', id };
    return this.audit.record(auth, { action, entity, customerId, details }, tx);
  }
}

/** Never spreads the row, which holds the secrets. */
function toWebhook(row: WebhookSubscription): Webhook {
  return {
    id: row.id,
    customerId: row.customerId,
    url: row.url,
    description: row.description,
    eventTypes: row.eventTypes as WebhookEventType[],
    status: row.status,
    notice: row.status === 'active' ? null : OFF_NOTICE,
    failingSince: row.failingSince?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}
