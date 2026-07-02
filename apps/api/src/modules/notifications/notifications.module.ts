import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { NotificationsConsumer } from './notifications.consumer';
import { NotificationPreferencesService } from './preferences.service';

@Module({
  imports: [IdentityModule],
  providers: [NotificationPreferencesService, NotificationsConsumer],
})
export class NotificationsModule {}
