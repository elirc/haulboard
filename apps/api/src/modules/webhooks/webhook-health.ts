import type { WebhookSubscription } from '@haulboard/db';
import { Injectable, Logger } from '@nestjs/common';
import { AuditService } from '../../platform/audit/audit.service';
import { systemContext } from '../../platform/auth/auth-context';
import type { Tx } from '../../platform/prisma/prisma.service';
import { UserDirectoryService } from '../identity/user-directory.service';
import { MessagesService } from '../messages/messages.service';

/**
 * Both have to be true. The days leave time for a weekend, and the number of tries keeps
 * a webhook alive that hardly gets any events.
 */
const DISABLE_AFTER_MS = 3 * 24 * 60 * 60 * 1000;
const DISABLE_AFTER_TRIES = 20;

/** Turns a webhook off when nothing has worked for a long time, and tells the customer. */
@Injectable()
export class WebhookHealth {
  private readonly logger = new Logger('Webhooks');

  constructor(
    private readonly audit: AuditService,
    private readonly users: UserDirectoryService,
    private readonly messages: MessagesService,
  ) {}

  async tryWorked(tx: Tx, id: string): Promise<void> {
    await tx.webhookSubscription.updateMany({
      where: { id, failingSince: { not: null } },
      data: { failedTries: 0, failingSince: null },
    });
  }

  async tryFailed(tx: Tx, id: string, error: string): Promise<void> {
    // Locks the row, so two tries that fail together cannot both turn it off. No row when
    // the customer deleted the webhook in the meantime.
    const [row] = await tx.webhookSubscription.updateManyAndReturn({
      where: { id },
      data: { failedTries: { increment: 1 } },
    });
    if (!row) return;

    const failingSince = row.failingSince ?? new Date();
    const isBroken =
      row.status === 'active' &&
      row.failedTries >= DISABLE_AFTER_TRIES &&
      Date.now() - failingSince.getTime() >= DISABLE_AFTER_MS;
    if (!isBroken && row.failingSince) return;
    await tx.webhookSubscription.update({
      where: { id },
      data: { failingSince, ...(isBroken && { status: 'disabled' }) },
    });
    if (isBroken) await this.tellCustomer(tx, row, error);
  }

  private async tellCustomer(tx: Tx, row: WebhookSubscription, error: string): Promise<void> {
    const { id, customerId, url, failedTries } = row;
    const { host } = new URL(url);
    this.logger.warn({ message: 'Disabled a webhook that keeps failing', webhookId: id });
    await this.audit.record(
      systemContext('webhooks'),
      {
        action: 'webhook.disabled',
        entity: { type: 'webhook', id },
        customerId,
        details: { host, failedTries, error },
      },
      tx,
    );
    const users = await this.users.activeUsers(tx, { role: 'customer', customerId });
    await this.messages.queue(
      tx,
      users.map(({ id: userId, name, email }) => ({
        channel: 'email' as const,
        template: 'webhook.disabled',
        recipient: email,
        userId,
        customerId,
        subject: `We turned off your webhook to ${host}`,
        body: [
          `Hello ${name},`,
          `Your webhook to ${host} has not worked for three days, so we turned it off. The last problem was: ${error}.`,
          'New events are not sent to it, and will not be sent later either. What was already waiting is kept for up to 30 days and continues when you turn the webhook on again.',
          'Send a test first to see whether it works.',
        ].join('\n\n'),
      })),
    );
  }
}
