import type { DomainEventPayloads, NotificationType, ShipmentStatus } from '@haulboard/contracts';
import { notificationText, type NotificationEvent } from './notification-text';

const RECORDED_AT = '2026-07-14T15:00:00.000Z';

const event = <T extends NotificationType>(type: T, payload: DomainEventPayloads[T]) =>
  ({
    id: '1',
    publicId: '7d0f7f0e-2f0a-4c52-9c39-1b7a3a1f5c11',
    type,
    version: 1,
    occurredAt: RECORDED_AT,
    customerId: 'acct-a',
    aggregate: { type: 'shipment', id: 'ship-1' },
    correlationId: null,
    payload,
  }) as NotificationEvent;

const statusChanged = (to: ShipmentStatus) =>
  event('shipment.status_changed', {
    reference: 'SHP-00000007',
    from: 'booked',
    to,
    occurredAt: '2026-07-14T13:05:00.000Z',
    source: 'carrier:pronghorn',
  });

describe('notificationText', () => {
  it('describes the steps on the way', () => {
    expect(notificationText(statusChanged('out_for_delivery'))).toEqual({
      title: 'SHP-00000007 went out for delivery',
      body: null,
      occurredAt: '2026-07-14T13:05:00.000Z',
    });
  });

  it.each(['booked', 'delivered', 'exception', 'cancelled'] as const)(
    'leaves a change to %s to the event of that name',
    (to) => {
      expect(notificationText(statusChanged(to))).toBeNull();
    },
  );

  it('uses the time of the delivery, not the time we heard about it', () => {
    const text = notificationText(
      event('shipment.delivered', {
        reference: 'SHP-00000007',
        deliveredAt: '2026-07-14T09:30:00.000Z',
        legIds: [],
        promisedDate: null,
      }),
    );
    expect(text?.occurredAt).toBe('2026-07-14T09:30:00.000Z');
  });

  it.each([
    [undefined, 'SHP-00000007 was delivered'],
    [false, 'SHP-00000007 was delivered'],
    [true, 'SHP-00000007 was delivered again'],
  ])('tells a second delivery from the first (deliveredBefore: %s)', (deliveredBefore, title) => {
    const text = notificationText(
      event('shipment.delivered', {
        reference: 'SHP-00000007',
        deliveredAt: '2026-07-14T09:30:00.000Z',
        legIds: [],
        promisedDate: null,
        deliveredBefore,
      }),
    );
    expect(text?.title).toBe(title);
  });

  it('passes on what went wrong', () => {
    const text = notificationText(
      event('shipment.exception', {
        reference: 'SHP-00000007',
        reason: 'Nobody at the address',
        legId: null,
      }),
    );
    expect(text).toEqual({
      title: 'SHP-00000007 ran into a problem',
      body: 'Nobody at the address',
      occurredAt: RECORDED_AT,
    });
  });
});
