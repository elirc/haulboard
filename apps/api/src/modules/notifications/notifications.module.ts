import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { InboxService } from './inbox.service';
import { NotificationsConsumer } from './notifications.consumer';
import { NotificationsController } from './notifications.controller';
import { NotificationPreferencesService } from './preferences.service';

@Module({
  imports: [IdentityModule],
  controllers: [NotificationsController],
  providers: [InboxService, NotificationPreferencesService, NotificationsConsumer],
})
export class NotificationsModule {}
