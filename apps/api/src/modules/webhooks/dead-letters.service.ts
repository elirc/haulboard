import type {
  ListDeadLettersQuery,
  Page,
  WebhookDeadLetter,
  WebhookDelivery,
  WebhookEventType,
} from '@haulboard/contracts';
import type {
  WebhookDeadLetter as DeadLetterRow,
  WebhookDelivery as DeliveryRow,
} from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { AuditService } from '../../platform/audit/audit.service';
import type { AuthContext } from '../../platform/auth/auth-context';
import { scopeToTenant } from '../../platform/auth/tenant';
import { ConflictError, NotFoundError } from '../../platform/http/errors';
import { afterCursor, toPage } from '../../platform/http/pagination';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { toDelivery } from './deliveries.service';

/** Deliveries that used up their tries, until somebody sends them again. */
@Injectable()
export class DeadLettersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Pass the transaction that marks the delivery as failed, so that there is never only one. */
  async add(tx: Tx, delivery: DeliveryRow): Promise<void> {
    await tx.webhookDeadLetter.create({
      data: {
        ...whatWeSend(delivery),
        attempts: delivery.attempts,
        responseStatus: delivery.responseStatus,
        responseBody: delivery.responseBody,
        lastError: delivery.lastError ?? '',
      },
    });
  }

  async list(
    auth: AuthContext,
    { customerId, webhookId, cursor, limit }: ListDeadLettersQuery,
  ): Promise<Page<WebhookDeadLetter>> {
    const rows = await this.prisma.client.webhookDeadLetter.findMany({
      where: scopeToTenant(auth, {
        customerId,
        subscriptionId: webhookId,
        ...afterCursor(cursor),
      }),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const { items, nextCursor } = toPage(rows, limit);
    return { items: items.map(toDeadLetter), nextCursor };
  }

  /**
   * Puts the delivery back in the queue, with all of its tries. It keeps its id and the id
   * of the event, so a receiver that has it already can tell. If it fails again, it
   * comes back here.
   */
  async redeliver(auth: AuthContext, id: string): Promise<WebhookDelivery> {
    return this.prisma.transaction(async (tx) => {
      const letter = await tx.webhookDeadLetter.findFirst({ where: scopeToTenant(auth, { id }) });
      if (!letter) throw new NotFoundError('Dead letter');

      // The webhook before the rest, as when it is deleted. The other way round, the two could
      // wait for each other. It also stays on until we are done.
      const [webhook] = await tx.$queryRaw<{ status: string }[]>`
        SELECT status::text FROM webhook_subscriptions
        WHERE id = ${letter.subscriptionId}::uuid
        FOR SHARE`;
      if (!webhook) throw new NotFoundError('Dead letter');
      if (webhook.status !== 'active') {
        const message = `This webhook is ${webhook.status}. It has to be on before we can send anything`;
        throw new ConflictError(message, 'webhook_not_active');
      }
      // Of two people who press the button together, one gets here and the other a 404.
      const { count } = await tx.webhookDeadLetter.deleteMany({ where: { id } });
      if (count === 0) throw new NotFoundError('Dead letter');

      // A new start in every way. With its old age, the daily clean-up could take the
      // delivery away before it is sent.
      const now = new Date();
      const fresh = {
        status: 'queued',
        attempts: 0,
        nextTryAt: now,
        createdAt: now,
        responseStatus: null,
        responseBody: null,
        lastError: null,
      } as const;
      const delivery = await tx.webhookDelivery.upsert({
        where: { id },
        create: { ...whatWeSend(letter), ...fresh },
        update: fresh,
      });
      await this.audit.record(
        auth,
        {
          action: 'webhook.redelivered',
          entity: { type: 'webhook', id: letter.subscriptionId },
          customerId: letter.customerId,
          details: { deliveryId: id, eventType: letter.eventType },
        },
        tx,
      );
      return toDelivery(delivery);
    });
  }
}

/** What a delivery and a dead letter have in common: everything that goes out. */
function whatWeSend(row: DeliveryRow | DeadLetterRow) {
  const { id, subscriptionId, customerId, eventId, eventType, body, correlationId } = row;
  return { id, subscriptionId, customerId, eventId, eventType, body, correlationId };
}

function toDeadLetter(row: DeadLetterRow): WebhookDeadLetter {
  return {
    id: row.id,
    webhookId: row.subscriptionId,
    customerId: row.customerId,
    eventId: row.eventId,
    eventType: row.eventType as WebhookEventType,
    attempts: row.attempts,
    responseStatus: row.responseStatus,
    responseBody: row.responseBody,
    lastError: row.lastError,
    body: row.body,
    failedAt: row.createdAt.toISOString(),
  };
}
