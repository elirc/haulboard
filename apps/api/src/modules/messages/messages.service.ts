import type { MessageQuery, OutboundMessageItem, Page } from '@haulboard/contracts';
import type { OutboundMessage } from '@haulboard/db';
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
   * never sees it, and we erase it when the message is sent or given up.
   */
  secret?: boolean;
}

export interface NewText extends NewMessageBase {
  channel: 'sms';
  /** Of the recipient. We send no texts at night. */
  timeZone: string;
}

export type NewMessage = NewEmail | NewText;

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
