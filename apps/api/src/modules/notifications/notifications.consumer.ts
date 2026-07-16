import {
  NOTIFICATION_RULES,
  NOTIFICATION_TYPES,
  type DomainEvent,
  type NotificationChannels,
  type Role,
} from '@haulboard/contracts';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/config';
import { EventConsumers, type EventConsumer } from '../../platform/outbox/event-consumers';
import type { Tx } from '../../platform/prisma/prisma.service';
import { UserDirectoryService, type DirectoryUser } from '../identity/user-directory.service';
import { MessagesService, type NewMessage } from '../messages/messages.service';
import { NotificationContactsService, type Phone } from './contacts.service';
import {
  notificationText,
  type NotificationEvent,
  type NotificationText,
} from './notification-text';
import { NotificationPreferencesService } from './preferences.service';
import { shipmentEmail, shipmentSms } from './shipment-messages';

interface Recipient extends DirectoryUser {
  channels: NotificationChannels;
  phone?: Phone;
}

/** Tells the people who should hear about a shipment event, the way each of them chose. */
@Injectable()
export class NotificationsConsumer implements EventConsumer, OnModuleInit {
  readonly name = 'notifications';
  readonly events = NOTIFICATION_TYPES;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly consumers: EventConsumers,
    private readonly users: UserDirectoryService,
    private readonly preferences: NotificationPreferencesService,
    private readonly contacts: NotificationContactsService,
    private readonly messages: MessagesService,
  ) {}

  onModuleInit(): void {
    this.consumers.register(this);
  }

  async handle(event: DomainEvent): Promise<void> {
    // One transaction for everyone and every channel, so a retry neither skips people nor
    // tells them twice.
    await this.consumers.once(this.name, event, (tx) =>
      this.notify(tx, event as NotificationEvent),
    );
  }

  private async notify(tx: Tx, event: NotificationEvent): Promise<void> {
    const text = notificationText(event);
    if (!text) return;

    const recipients = await this.recipients(tx, event);
    await tx.notification.createMany({
      data: recipients
        .filter(({ channels }) => channels.inApp)
        .map(({ id }) => ({
          ...text,
          userId: id,
          type: event.type,
          subjectType: event.aggregate.type,
          subjectId: event.aggregate.id,
        })),
    });
    await this.messages.queue(
      tx,
      recipients.flatMap((recipient) => this.messagesFor(recipient, event, text)),
    );
  }

  private async recipients(tx: Tx, event: NotificationEvent): Promise<Recipient[]> {
    const recipients: Recipient[] = [];
    const rules = Object.entries(NOTIFICATION_RULES[event.type]) as [Role, NotificationChannels][];
    for (const [role, defaults] of rules) {
      const users = await this.usersWith(tx, role, event.customerId);
      const ids = users.map((user) => user.id);
      const channels = await this.preferences.channels(tx, event.type, defaults, ids);
      const phones = await this.contacts.phones(tx, ids);
      for (const user of users) {
        recipients.push({
          ...user,
          channels: channels.get(user.id) ?? defaults,
          phone: phones.get(user.id),
        });
      }
    }
    return recipients;
  }

  private async usersWith(tx: Tx, role: Role, customerId: string | null): Promise<DirectoryUser[]> {
    if (role !== 'customer') return this.users.activeUsers(tx, { role });
    return customerId ? this.users.activeUsers(tx, { role, customerId }) : [];
  }

  private messagesFor(
    { id, name, email, channels, phone }: Recipient,
    event: NotificationEvent,
    text: NotificationText,
  ): NewMessage[] {
    const common = { template: event.type, userId: id, customerId: event.customerId };
    const messages: NewMessage[] = [];
    if (channels.email) {
      const shipmentUrl = `${this.config.WEB_ORIGIN}/shipments/${event.aggregate.id}`;
      messages.push({
        ...common,
        ...shipmentEmail(text, { name, shipmentUrl }),
        channel: 'email',
        recipient: email,
      });
    }
    if (channels.sms && phone) {
      messages.push({
        ...common,
        channel: 'sms',
        recipient: phone.number,
        timeZone: phone.timeZone,
        body: shipmentSms(text),
      });
    }
    return messages;
  }
}
