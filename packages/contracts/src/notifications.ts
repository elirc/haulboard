import { z } from 'zod';
import type { Role } from './auth';
import { pageQuerySchema } from './common';
import type { DomainEventType } from './events';

/** Domain events that can become a notification. */
export const NOTIFICATION_TYPES = [
  'shipment.booked',
  'shipment.status_changed',
  'shipment.delivered',
  'shipment.exception',
  'shipment.cancelled',
] as const satisfies readonly DomainEventType[];
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export interface NotificationRule {
  /** `customer` means the users of the account the event belongs to. */
  roles: readonly Role[];
  /** What a user gets who never touched the setting. */
  inApp: boolean;
}

export const NOTIFICATION_RULES: Record<NotificationType, NotificationRule> = {
  'shipment.booked': { roles: ['customer'], inApp: true },
  // Several per shipment, so people ask for them instead of having to turn them off.
  'shipment.status_changed': { roles: ['customer'], inApp: false },
  'shipment.delivered': { roles: ['customer'], inApp: true },
  'shipment.exception': { roles: ['customer', 'dispatcher'], inApp: true },
  'shipment.cancelled': { roles: ['customer'], inApp: true },
};

export function notificationTypesFor(role: Role): NotificationType[] {
  return NOTIFICATION_TYPES.filter((type) => NOTIFICATION_RULES[type].roles.includes(role));
}

export interface NotificationItem {
  id: string;
  type: NotificationType;
  title: string;
  body: string | null;
  /** What it is about, so that the app can link to it. */
  subject: { type: string; id: string };
  /** When it happened. Can be long before `createdAt`, because carriers report late. */
  occurredAt: string;
  createdAt: string;
  readAt: string | null;
}

export const notificationQuerySchema = pageQuerySchema.extend({
  unread: z.stringbool().default(false),
});
export type NotificationQuery = z.infer<typeof notificationQuerySchema>;

export interface UnreadCount {
  count: number;
}

export const markAllReadSchema = z.object({
  /**
   * `createdAt` of the newest notification on the screen. Anything that arrived
   * after it has not been seen, so it stays unread.
   */
  upTo: z.iso.datetime(),
});
export type MarkAllReadInput = z.infer<typeof markAllReadSchema>;

export const notificationTypeSchema = z.enum(NOTIFICATION_TYPES);

export const notificationPreferenceSchema = z.object({ inApp: z.boolean() });
export type NotificationPreferenceInput = z.infer<typeof notificationPreferenceSchema>;

export interface NotificationPreferenceItem extends NotificationPreferenceInput {
  type: NotificationType;
}
