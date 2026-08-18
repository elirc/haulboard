import type { DomainEvent, NotificationType, ShipmentStatus } from '@haulboard/contracts';

/** Checking `type` also tells TypeScript which payload it is. */
export type NotificationEvent = {
  [T in NotificationType]: DomainEvent<T>;
}[NotificationType];

export interface NotificationText {
  title: string;
  body: string | null;
  occurredAt: string;
}

/**
 * Steps that only `shipment.status_changed` reports. The other statuses publish an
 * event of their own, and we notify about that one. See docs/event-catalogue.md.
 */
const STEPS: Partial<Record<ShipmentStatus, string>> = {
  picked_up: 'was picked up',
  in_transit: 'went into transit',
  out_for_delivery: 'went out for delivery',
};

/**
 * What a notification says, or null when the event needs none. The text is in the past
 * tense, because events can arrive late and in any order: "is out for delivery" may not be
 * true any more. Times stay out of it: only the browser knows the reader's time zone.
 */
export function notificationText(event: NotificationEvent): NotificationText | null {
  const { reference } = event.payload;
  switch (event.type) {
    case 'shipment.booked':
      return { title: `${reference} was booked`, body: null, occurredAt: event.occurredAt };
    case 'shipment.status_changed': {
      const step = STEPS[event.payload.to];
      if (!step) return null;
      return { title: `${reference} ${step}`, body: null, occurredAt: event.payload.occurredAt };
    }
    case 'shipment.delivered':
      return {
        title: `${reference} was delivered${event.payload.deliveredBefore ? ' again' : ''}`,
        body: null,
        occurredAt: event.payload.deliveredAt,
      };
    case 'shipment.exception':
      return {
        title: `${reference} ran into a problem`,
        body: event.payload.reason,
        occurredAt: event.occurredAt,
      };
    case 'shipment.cancelled':
      return {
        title: `${reference} was cancelled`,
        body: event.payload.reason,
        occurredAt: event.occurredAt,
      };
  }
}
