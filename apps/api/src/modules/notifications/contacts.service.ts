import type { NotificationContact, NotificationContactInput } from '@haulboard/contracts';
import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { MessagesService } from '../messages/messages.service';

export interface Phone {
  number: string;
  timeZone: string;
}

/** Where people get their texts. */
@Injectable()
export class NotificationContactsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly messages: MessagesService,
  ) {}

  async get(auth: AuthContext): Promise<NotificationContact> {
    const saved = await this.prisma.client.notificationContact.findUnique({
      where: { userId: auth.actorId },
    });
    return { phone: saved?.phone ?? null, timeZone: saved?.timeZone ?? null };
  }

  /** Texts that wait for the morning do not go to a number that is no longer theirs. */
  async set(auth: AuthContext, input: NotificationContactInput): Promise<NotificationContact> {
    const userId = auth.actorId;
    return this.prisma.transaction(async (tx) => {
      const { phone, timeZone } = await tx.notificationContact.upsert({
        where: { userId },
        create: { ...input, userId },
        update: input,
      });
      await this.messages.withdraw(tx, { userId, channel: 'sms', exceptTo: phone ?? undefined });
      return { phone, timeZone };
    });
  }

  /** By user id. Users without a phone number are not in the map. */
  async phones(tx: Tx, userIds: string[]): Promise<Map<string, Phone>> {
    const saved = await tx.notificationContact.findMany({ where: { userId: { in: userIds } } });
    return new Map(
      saved.flatMap(({ userId, phone, timeZone }) =>
        phone ? [[userId, { number: phone, timeZone }] as const] : [],
      ),
    );
  }
}
