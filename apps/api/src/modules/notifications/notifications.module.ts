import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { MessagesModule } from '../messages/messages.module';
import { NotificationContactsService } from './contacts.service';
import { InboxService } from './inbox.service';
import { NotificationsConsumer } from './notifications.consumer';
import { NotificationsController } from './notifications.controller';
import { NotificationPreferencesService } from './preferences.service';

@Module({
  imports: [IdentityModule, MessagesModule],
  controllers: [NotificationsController],
  providers: [
    InboxService,
    NotificationContactsService,
    NotificationPreferencesService,
    NotificationsConsumer,
  ],
})
export class NotificationsModule {}
