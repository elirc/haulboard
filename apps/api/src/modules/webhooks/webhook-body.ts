import type { DomainEvent, WebhookBody, WebhookData, WebhookEventType } from '@haulboard/contracts';

/** Checking `type` also tells TypeScript which payload it is. */
export type WebhookEvent = { [T in WebhookEventType]: DomainEvent<T> }[WebhookEventType];

/** The same text for every webhook and every try. */
export function webhookBody(event: WebhookEvent): string {
  const { publicId: id, type, occurredAt: createdAt } = event;
  const body: WebhookBody = { id, type, createdAt, data: publicData(event) };
  return JSON.stringify(body);
}

/** Field by field, so that a new field in our event stays with us until we decide otherwise. */
function publicData(event: WebhookEvent): WebhookData[WebhookEventType] {
  const { id } = event.aggregate;
  switch (event.type) {
    case 'shipment.booked': {
      const { reference, serviceLevel } = event.payload;
      return { shipmentId: id, reference, serviceLevel };
    }
    case 'shipment.status_changed': {
      const { reference, from, to, occurredAt } = event.payload;
      return { shipmentId: id, reference, from, to, occurredAt };
    }
    case 'shipment.delivered': {
      const { reference, deliveredAt, promisedDate, deliveredBefore = false } = event.payload;
      return { shipmentId: id, reference, deliveredAt, promisedDate, deliveredBefore };
    }
    case 'shipment.exception': {
      const { reference, reason } = event.payload;
      return { shipmentId: id, reference, reason };
    }
    case 'shipment.cancelled': {
      const { reference, reason, cancelledBy } = event.payload;
      return { shipmentId: id, reference, reason, cancelledBy };
    }
    case 'order.dispatched': {
      const { orderId, shipmentIds } = event.payload;
      return { orderId, shipmentIds };
    }
    case 'invoice.issued': {
      const { invoiceId, number, totalCents, dueDate } = event.payload;
      return { invoiceId, number, totalCents, dueDate };
    }
  }
}
