import { z } from 'zod';
import type { Role } from './auth';
import { pageQuerySchema, timeZoneSchema } from './common';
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

/** Where one person gets one type of notification. */
export interface NotificationChannels {
  inApp: boolean;
  email: boolean;
  /** Needs a phone number as well, see `NotificationContact`. */
  sms: boolean;
}

const OFF: NotificationChannels = { inApp: false, email: false, sms: false };
const IN_APP: NotificationChannels = { ...OFF, inApp: true };

/**
 * Who can receive what, and what they get when they never touched the settings.
 * `customer` means the users of the account the event belongs to.
 */
export const NOTIFICATION_RULES: Record<
  NotificationType,
  Partial<Record<Role, NotificationChannels>>
> = {
  'shipment.booked': { customer: IN_APP },
  // Several per shipment, so people ask for them instead of having to turn them off.
  'shipment.status_changed': { customer: OFF },
  'shipment.delivered': { customer: IN_APP },
  // Dispatchers hear about every account, which is too much for a mailbox.
  'shipment.exception': { customer: { ...IN_APP, email: true }, dispatcher: IN_APP },
  'shipment.cancelled': { customer: IN_APP },
};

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

/** Channels that are left out stay as they are. */
export const notificationPreferenceSchema = z
  .object({ inApp: z.boolean(), email: z.boolean(), sms: z.boolean() })
  .partial()
  .refine((input) => Object.keys(input).length > 0, 'Choose at least one channel');
export type NotificationPreferenceInput = z.infer<typeof notificationPreferenceSchema>;

export interface NotificationPreferenceItem extends NotificationChannels {
  type: NotificationType;
}

export const notificationContactSchema = z.object({
  /** With the country code. Null turns off all texts. */
  phone: z
    .string()
    .regex(/^\+[1-9]\d{7,14}$/, 'Use the country code and digits only, such as +12125550142')
    .nullable(),
  /** We send no texts at night. */
  timeZone: timeZoneSchema,
});
export type NotificationContactInput = z.infer<typeof notificationContactSchema>;

/** Both are null until the user saves them. Email goes to the address they sign in with. */
export interface NotificationContact {
  phone: string | null;
  timeZone: string | null;
}
