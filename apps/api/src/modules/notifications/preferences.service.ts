import {
  NOTIFICATION_RULES,
  NOTIFICATION_TYPES,
  type NotificationChannels,
  type NotificationPreferenceInput,
  type NotificationPreferenceItem,
  type NotificationType,
} from '@haulboard/contracts';
import type { NotificationPreference } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { InvalidInputError } from '../../platform/http/errors';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { NotificationContactsService } from './contacts.service';

/** The table holds only what people changed, so a new default reaches everyone else. */
@Injectable()
export class NotificationPreferencesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly contacts: NotificationContactsService,
  ) {}

  /** Every type the caller can receive, changed or not. */
  async list(auth: AuthContext): Promise<NotificationPreferenceItem[]> {
    const rows = await this.prisma.client.notificationPreference.findMany({
      where: { userId: auth.actorId },
    });
    const saved = new Map(rows.map((row) => [row.eventType, row]));
    return NOTIFICATION_TYPES.flatMap((type) => {
      const defaults = NOTIFICATION_RULES[type][auth.role];
      return defaults ? [{ type, ...withDefaults(defaults, saved.get(type)) }] : [];
    });
  }

  async set(
    auth: AuthContext,
    type: NotificationType,
    input: NotificationPreferenceInput,
  ): Promise<NotificationPreferenceItem> {
    const defaults = NOTIFICATION_RULES[type][auth.role];
    if (!defaults) throw new InvalidInputError('Your role does not receive this notification');
    if (input.sms && !(await this.contacts.get(auth)).phone) {
      throw new InvalidInputError('Add a phone number before you turn on texts');
    }

    const key = { userId: auth.actorId, eventType: type };
    const saved = await this.prisma.client.notificationPreference.upsert({
      where: { userId_eventType: key },
      create: { ...key, ...input },
      update: input,
    });
    return { type, ...withDefaults(defaults, saved) };
  }

  /** What each of these users chose, by user id. */
  async channels(
    tx: Tx,
    type: NotificationType,
    defaults: NotificationChannels,
    userIds: string[],
  ): Promise<Map<string, NotificationChannels>> {
    const rows = await tx.notificationPreference.findMany({
      where: { eventType: type, userId: { in: userIds } },
    });
    const saved = new Map(rows.map((row) => [row.userId, row]));
    return new Map(userIds.map((id) => [id, withDefaults(defaults, saved.get(id))]));
  }
}

function withDefaults(
  defaults: NotificationChannels,
  saved: NotificationPreference | undefined,
): NotificationChannels {
  return {
    inApp: saved?.inApp ?? defaults.inApp,
    email: saved?.email ?? defaults.email,
    sms: saved?.sms ?? defaults.sms,
  };
}
