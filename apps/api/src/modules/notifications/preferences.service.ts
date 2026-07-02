import {
  NOTIFICATION_RULES,
  notificationTypesFor,
  type NotificationPreferenceInput,
  type NotificationPreferenceItem,
  type NotificationType,
} from '@haulboard/contracts';
import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { InvalidInputError } from '../../platform/http/errors';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';

/** The table holds only what people changed, so a new default reaches everyone else. */
@Injectable()
export class NotificationPreferencesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Every type the caller can receive, changed or not. */
  async list(auth: AuthContext): Promise<NotificationPreferenceItem[]> {
    const saved = await this.prisma.client.notificationPreference.findMany({
      where: { userId: auth.actorId },
    });
    const inApp = new Map(saved.map((row) => [row.eventType, row.inApp]));
    return notificationTypesFor(auth.role).map((type) => ({
      type,
      inApp: inApp.get(type) ?? NOTIFICATION_RULES[type].inApp,
    }));
  }

  async set(
    auth: AuthContext,
    type: NotificationType,
    { inApp }: NotificationPreferenceInput,
  ): Promise<NotificationPreferenceItem> {
    if (!notificationTypesFor(auth.role).includes(type)) {
      throw new InvalidInputError('Your role does not receive this notification');
    }
    const key = { userId: auth.actorId, eventType: type };
    await this.prisma.client.notificationPreference.upsert({
      where: { userId_eventType: key },
      create: { ...key, inApp },
      update: { inApp },
    });
    return { type, inApp };
  }

  /** The users among `userIds` who want this type in the app. */
  async keepInApp(tx: Tx, type: NotificationType, userIds: string[]): Promise<string[]> {
    const saved = await tx.notificationPreference.findMany({
      where: { eventType: type, userId: { in: userIds } },
    });
    const inApp = new Map(saved.map((row) => [row.userId, row.inApp]));
    return userIds.filter((id) => inApp.get(id) ?? NOTIFICATION_RULES[type].inApp);
  }
}
