import { z } from 'zod';
import { pageQuerySchema } from './common';

export const MESSAGE_CHANNELS = ['email', 'sms'] as const;
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];

/**
 * `queued` messages wait for their first try, for a retry, or for the end of the night.
 * `withdrawn` ones were taken back before that, for example because the number was removed.
 */
export const MESSAGE_STATUSES = ['queued', 'sent', 'failed', 'withdrawn'] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

/** `GET /api/admin/messages`, newest first. */
export const messageQuerySchema = pageQuerySchema.extend({
  channel: z.enum(MESSAGE_CHANNELS).optional(),
  status: z.enum(MESSAGE_STATUSES).optional(),
  /** The whole email address or phone number. */
  recipient: z.string().trim().toLowerCase().max(320).optional(),
});
export type MessageQuery = z.infer<typeof messageQuerySchema>;

export interface OutboundMessageItem {
  id: string;
  channel: MessageChannel;
  status: MessageStatus;
  recipient: string;
  /** Which text it is, such as "shipment.exception". */
  template: string;
  subject: string | null;
  /** Null when the text holds something only the recipient may see. */
  body: string | null;
  userId: string | null;
  customerId: string | null;
  attempts: number;
  lastError: string | null;
  /** When a queued message is tried next. */
  sendAt: string;
  sentAt: string | null;
  createdAt: string;
}
