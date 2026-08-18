import { z } from 'zod';
import { pageQuerySchema } from './common';
import type { DomainEventType } from './events';
import type { ShipmentStatus } from './shipment-status';
import type { ServiceLevel } from './shipments';

/** What customers can subscribe to. They build on these names, so the names stay. */
export const WEBHOOK_EVENT_TYPES = [
  'shipment.booked',
  'shipment.status_changed',
  'shipment.delivered',
  'shipment.exception',
  'shipment.cancelled',
  'order.dispatched',
  'invoice.issued',
] as const satisfies readonly DomainEventType[];
export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number];

/** What the test button sends. It goes to one webhook, and nobody can subscribe to it. */
export const WEBHOOK_TEST_TYPE = 'webhook.test';

/**
 * `data` in the body, by type. Written out and not taken from our events, so that a new
 * field in an event does not reach customers by accident.
 */
export interface WebhookData {
  'shipment.booked': { shipmentId: string; reference: string; serviceLevel: ServiceLevel };
  'shipment.status_changed': {
    shipmentId: string;
    reference: string;
    from: ShipmentStatus;
    to: ShipmentStatus;
    occurredAt: string;
  };
  'shipment.delivered': {
    shipmentId: string;
    reference: string;
    deliveredAt: string;
    promisedDate: string | null;
    /** We had reopened the shipment, so this is a real second delivery and not a repeat. */
    deliveredBefore: boolean;
  };
  'shipment.exception': { shipmentId: string; reference: string; reason: string };
  'shipment.cancelled': {
    shipmentId: string;
    reference: string;
    reason: string | null;
    cancelledBy: 'customer' | 'staff' | 'system';
  };
  'order.dispatched': { orderId: string; shipmentIds: string[] };
  'invoice.issued': { invoiceId: string; number: string; totalCents: number; dueDate: string };
  'webhook.test': { message: string };
}

/** What we send. */
export interface WebhookBody<T extends keyof WebhookData = keyof WebhookData> {
  /** Belongs to the event. Receivers use it to notice an event that they already have. */
  id: string;
  type: T;
  createdAt: string;
  data: WebhookData[T];
}

/** `paused` by the customer, or `disabled` by us because every try failed for days. */
export const WEBHOOK_STATUSES = ['active', 'paused', 'disabled'] as const;
export type WebhookStatus = (typeof WEBHOOK_STATUSES)[number];

export const WEBHOOK_DELIVERY_STATUSES = ['queued', 'delivered', 'failed'] as const;
export type WebhookDeliveryStatus = (typeof WEBHOOK_DELIVERY_STATUSES)[number];

/** The API checks more than this: https, and an address that the internet can reach. */
const urlSchema = z
  .string()
  .trim()
  .max(2000)
  .pipe(
    z.url({
      protocol: /^https?$/,
      error: 'Enter a full address, such as https://example.com/webhooks',
    }),
  );
const eventTypesSchema = z
  .array(z.enum(WEBHOOK_EVENT_TYPES))
  .min(1, 'Choose at least one event')
  .transform((types) => [...new Set(types)]);
const descriptionSchema = z.string().trim().max(200);

export const createWebhookSchema = z.object({
  /** Staff have to name the account. For customers it is always their own. */
  customerId: z.uuid().optional(),
  url: urlSchema,
  description: descriptionSchema.optional(),
  eventTypes: eventTypesSchema,
});
export type CreateWebhookInput = z.infer<typeof createWebhookSchema>;

export const updateWebhookSchema = z.object({
  url: urlSchema.optional(),
  description: descriptionSchema.nullable().optional(),
  eventTypes: eventTypesSchema.optional(),
  /** `active` also turns a webhook on again that we disabled. */
  status: z.enum(['active', 'paused']).optional(),
});
export type UpdateWebhookInput = z.infer<typeof updateWebhookSchema>;

export const rotateWebhookSecretSchema = z
  .object({
    /** For a secret that leaked. Without it we sign with both for 24 hours. */
    dropOld: z.boolean().default(false),
  })
  .default({ dropOld: false });
export type RotateWebhookSecretInput = z.infer<typeof rotateWebhookSecretSchema>;

export const listWebhooksQuerySchema = pageQuerySchema.extend({
  customerId: z.uuid().optional(),
});
export type ListWebhooksQuery = z.infer<typeof listWebhooksQuerySchema>;

export const listWebhookDeliveriesQuerySchema = pageQuerySchema.extend({
  status: z.enum(WEBHOOK_DELIVERY_STATUSES).optional(),
});
export type ListWebhookDeliveriesQuery = z.infer<typeof listWebhookDeliveriesQuerySchema>;

export interface Webhook {
  id: string;
  customerId: string;
  url: string;
  description: string | null;
  eventTypes: WebhookEventType[];
  status: WebhookStatus;
  /** What it means that the webhook is off, to show next to the status. Null while it is on. */
  notice: string | null;
  /** The first of the tries that failed one after the other. Null when the last one worked. */
  failingSince: string | null;
  createdAt: string;
}

/** Only in the answer that made the secret. We never show it again. */
export interface WebhookWithSecret extends Webhook {
  secret: string;
}

export interface WebhookDelivery {
  id: string;
  /** `id` in the body. */
  eventId: string;
  eventType: WebhookEventType | typeof WEBHOOK_TEST_TYPE;
  status: WebhookDeliveryStatus;
  attempts: number;
  /** Null when there is no next try. Nothing is sent while the webhook is not active. */
  nextTryAt: string | null;
  /** Of the last try, like the two below. Null when nobody answered. */
  responseStatus: number | null;
  /** The first 1 KB. */
  responseBody: string | null;
  lastError: string | null;
  /** Exactly what we send. */
  body: string;
  createdAt: string;
  deliveredAt: string | null;
}

export const listDeadLettersQuerySchema = pageQuerySchema.extend({
  customerId: z.uuid().optional(),
  webhookId: z.uuid().optional(),
});
export type ListDeadLettersQuery = z.infer<typeof listDeadLettersQuerySchema>;

/** A delivery that used up its tries. For staff, who can send it again. */
export interface WebhookDeadLetter {
  /** The id of the delivery. It stays the same when the delivery is sent again. */
  id: string;
  webhookId: string;
  customerId: string;
  eventId: string;
  eventType: WebhookEventType;
  attempts: number;
  responseStatus: number | null;
  responseBody: string | null;
  lastError: string;
  body: string;
  /** When the last try failed. */
  failedAt: string;
}
