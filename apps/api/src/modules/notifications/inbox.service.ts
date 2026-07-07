import type {
  MarkAllReadInput,
  NotificationItem,
  NotificationQuery,
  NotificationType,
  Page,
} from '@haulboard/contracts';
import type { Notification } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { NotFoundError } from '../../platform/http/errors';
import { afterCursor, toPage } from '../../platform/http/pagination';
import { PrismaService } from '../../platform/prisma/prisma.service';

/** A user's own notifications. Every query filters by the caller, staff included. */
@Injectable()
export class InboxService {
  constructor(private readonly prisma: PrismaService) {}

  async list(auth: AuthContext, query: NotificationQuery): Promise<Page<NotificationItem>> {
    const rows = await this.prisma.client.notification.findMany({
      where: {
        userId: auth.actorId,
        ...(query.unread ? { readAt: null } : {}),
        ...afterCursor(query.cursor),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    const { items, nextCursor } = toPage(rows, query.limit);
    return { items: items.map(toItem), nextCursor };
  }

  async countUnread(auth: AuthContext): Promise<number> {
    return this.prisma.client.notification.count({
      where: { userId: auth.actorId, readAt: null },
    });
  }

  /** Reading twice is fine and keeps the first time. */
  async markRead(auth: AuthContext, id: string): Promise<void> {
    const own = { id, userId: auth.actorId };
    const { count } = await this.prisma.client.notification.updateMany({
      where: { ...own, readAt: null },
      data: { readAt: new Date() },
    });
    if (count > 0) return;
    const alreadyRead = await this.prisma.client.notification.count({ where: own });
    if (!alreadyRead) throw new NotFoundError('Notification');
  }

  async markAllRead(auth: AuthContext, { upTo }: MarkAllReadInput): Promise<void> {
    await this.prisma.client.notification.updateMany({
      where: { userId: auth.actorId, readAt: null, createdAt: { lte: new Date(upTo) } },
      data: { readAt: new Date() },
    });
  }
}

function toItem(row: Notification): NotificationItem {
  return {
    id: row.id,
    type: row.type as NotificationType,
    title: row.title,
    body: row.body,
    subject: { type: row.subjectType, id: row.subjectId },
    occurredAt: row.occurredAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    readAt: row.readAt?.toISOString() ?? null,
  };
}
