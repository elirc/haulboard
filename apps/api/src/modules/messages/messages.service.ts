import type { MessageChannel, MessageQuery, OutboundMessageItem, Page } from '@haulboard/contracts';
import type { OutboundMessage, Prisma } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { scopeToTenant } from '../../platform/auth/tenant';
import { afterCursor, toPage } from '../../platform/http/pagination';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';

interface NewMessageBase {
  recipient: string;
  /** Which text it is, so that support can find it: "shipment.exception". */
  template: string;
  body: string;
  userId?: string;
  customerId?: string | null;
}

export interface NewEmail extends NewMessageBase {
  channel: 'email';
  subject: string;
  /**
   * The body holds something only the recipient may see, such as a password link. Support
   * never sees it, and we erase it when the message is sent, given up or withdrawn.
   */
  secret?: boolean;
}

export interface NewText extends NewMessageBase {
  channel: 'sms';
  /** Of the recipient. We send no texts at night. */
  timeZone: string;
}

export type NewMessage = NewEmail | NewText;

/** Which waiting messages of a user to take back. Every one of them when only the user is given. */
export interface WithdrawFilter {
  userId: string;
  channel?: MessageChannel;
  templates?: readonly string[];
  /** Leaves messages to this address or number alone. */
  exceptTo?: string;
}

@Injectable()
export class MessagesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Saves messages that the `messages` job sends a moment later. Pass the transaction of
   * the change they are about: if it fails, nobody hears about it.
   */
  async queue(tx: Tx, messages: NewMessage[]): Promise<void> {
    await tx.outboundMessage.createMany({ data: messages });
  }

  /**
   * Takes back what was not sent yet. Whoever makes a message wrong calls this, in the same
   * transaction: the user removed the number, or a newer link replaces the one in it. A
   * message that the job is sending at this moment still goes out.
   */
  async withdraw(tx: Tx, { userId, channel, templates, exceptTo }: WithdrawFilter): Promise<void> {
    const waiting: Prisma.OutboundMessageWhereInput = {
      status: 'queued',
      userId,
      channel,
      template: templates && { in: [...templates] },
      recipient: exceptTo === undefined ? undefined : { not: exceptTo },
    };
    await tx.outboundMessage.updateMany({
      where: { ...waiting, secret: true },
      data: { status: 'withdrawn', body: null },
    });
    await tx.outboundMessage.updateMany({ where: waiting, data: { status: 'withdrawn' } });
  }

  async list(auth: AuthContext, query: MessageQuery): Promise<Page<OutboundMessageItem>> {
    const { channel, status, recipient } = query;
    const rows = await this.prisma.client.outboundMessage.findMany({
      where: scopeToTenant(auth, { channel, status, recipient, ...afterCursor(query.cursor) }),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    const { items, nextCursor } = toPage(rows, query.limit);
    return { items: items.map(toItem), nextCursor };
  }
}

function toItem(row: OutboundMessage): OutboundMessageItem {
  return {
    id: row.id,
    channel: row.channel,
    status: row.status,
    recipient: row.recipient,
    template: row.template,
    subject: row.subject,
    body: row.secret ? null : row.body,
    userId: row.userId,
    customerId: row.customerId,
    attempts: row.attempts,
    lastError: row.lastError,
    sendAt: row.sendAt.toISOString(),
    sentAt: row.sentAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}
