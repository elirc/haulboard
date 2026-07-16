import {
  markAllReadSchema,
  notificationContactSchema,
  notificationPreferenceSchema,
  notificationQuerySchema,
  notificationTypeSchema,
  type MarkAllReadInput,
  type NotificationContact,
  type NotificationContactInput,
  type NotificationItem,
  type NotificationPreferenceInput,
  type NotificationPreferenceItem,
  type NotificationQuery,
  type NotificationType,
  type Page,
  type UnreadCount,
} from '@haulboard/contracts';
import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth } from '../../platform/auth/decorators';
import { IdPipe } from '../../platform/http/id.pipe';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { NotificationContactsService } from './contacts.service';
import { InboxService } from './inbox.service';
import { NotificationPreferencesService } from './preferences.service';

/** Open to every role: people only ever see and change what is their own. */
@Controller('api/notifications')
export class NotificationsController {
  constructor(
    private readonly inbox: InboxService,
    private readonly preferences: NotificationPreferencesService,
    private readonly contacts: NotificationContactsService,
  ) {}

  @Get()
  list(
    @Auth() auth: AuthContext,
    @Query(new ZodPipe(notificationQuerySchema)) query: NotificationQuery,
  ): Promise<Page<NotificationItem>> {
    return this.inbox.list(auth, query);
  }

  @Get('unread-count')
  async unreadCount(@Auth() auth: AuthContext): Promise<UnreadCount> {
    return { count: await this.inbox.countUnread(auth) };
  }

  @Post('read-all')
  @HttpCode(204)
  markAllRead(
    @Auth() auth: AuthContext,
    @Body(new ZodPipe(markAllReadSchema)) input: MarkAllReadInput,
  ): Promise<void> {
    return this.inbox.markAllRead(auth, input);
  }

  @Post(':id/read')
  @HttpCode(204)
  markRead(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Notification')) id: string,
  ): Promise<void> {
    return this.inbox.markRead(auth, id);
  }

  @Get('preferences')
  async listPreferences(
    @Auth() auth: AuthContext,
  ): Promise<{ items: NotificationPreferenceItem[] }> {
    return { items: await this.preferences.list(auth) };
  }

  @Put('preferences/:type')
  setPreference(
    @Auth() auth: AuthContext,
    @Param('type', new ZodPipe(notificationTypeSchema)) type: NotificationType,
    @Body(new ZodPipe(notificationPreferenceSchema)) input: NotificationPreferenceInput,
  ): Promise<NotificationPreferenceItem> {
    return this.preferences.set(auth, type, input);
  }

  @Get('contact')
  getContact(@Auth() auth: AuthContext): Promise<NotificationContact> {
    return this.contacts.get(auth);
  }

  @Put('contact')
  setContact(
    @Auth() auth: AuthContext,
    @Body(new ZodPipe(notificationContactSchema)) input: NotificationContactInput,
  ): Promise<NotificationContact> {
    return this.contacts.set(auth, input);
  }
}
