import { NOTIFICATION_RULES, NOTIFICATION_TYPES, type DomainEvent } from '@haulboard/contracts';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { EventConsumers, type EventConsumer } from '../../platform/outbox/event-consumers';
import type { Tx } from '../../platform/prisma/prisma.service';
import { UserDirectoryService } from '../identity/user-directory.service';
import { notificationText, type NotificationEvent } from './notification-text';
import { NotificationPreferencesService } from './preferences.service';

/** Turns shipment events into one notification for each person who should hear about it. */
@Injectable()
export class NotificationsConsumer implements EventConsumer, OnModuleInit {
  readonly name = 'notifications';
  readonly events = NOTIFICATION_TYPES;

  constructor(
    private readonly consumers: EventConsumers,
    private readonly users: UserDirectoryService,
    private readonly preferences: NotificationPreferencesService,
  ) {}

  onModuleInit(): void {
    this.consumers.register(this);
  }

  async handle(event: DomainEvent): Promise<void> {
    // One transaction for everyone, so a retry neither skips people nor tells them twice.
    await this.consumers.once(this.name, event, (tx) =>
      this.notify(tx, event as NotificationEvent),
    );
  }

  private async notify(tx: Tx, event: NotificationEvent): Promise<void> {
    const text = notificationText(event);
    if (!text) return;

    const userIds = await this.preferences.keepInApp(
      tx,
      event.type,
      await this.audience(tx, event),
    );
    await tx.notification.createMany({
      data: userIds.map((userId) => ({
        ...text,
        userId,
        type: event.type,
        subjectType: event.aggregate.type,
        subjectId: event.aggregate.id,
      })),
    });
  }

  private async audience(tx: Tx, event: NotificationEvent): Promise<string[]> {
    const userIds: string[] = [];
    for (const role of NOTIFICATION_RULES[event.type].roles) {
      if (role !== 'customer') {
        userIds.push(...(await this.users.activeUserIds(tx, { role })));
      } else if (event.customerId) {
        const { customerId } = event;
        userIds.push(...(await this.users.activeUserIds(tx, { role, customerId })));
      }
    }
    return userIds;
  }
}
