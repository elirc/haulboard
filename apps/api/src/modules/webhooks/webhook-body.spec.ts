import type { DomainEventPayloads, WebhookEventType } from '@haulboard/contracts';
import { webhookBody, type WebhookEvent } from './webhook-body';

const event = <T extends WebhookEventType>(type: T, payload: DomainEventPayloads[T]) =>
  ({
    id: '184467',
    publicId: 'c1a5f0de-6d2f-4f0e-9a43-7f7f4f1b2a90',
    type,
    version: 1,
    occurredAt: '2026-07-14T09:31:07.000Z',
    customerId: '0b0f3a7e-6a39-4d0b-9c39-0f5a5b8f7e11',
    aggregate: { type: 'shipment', id: '5f6c3c1e-3c53-4a53-9d0c-0b2f0f0a7d10' },
    correlationId: 'req_8Zk2',
    payload,
  }) as unknown as WebhookEvent;

describe('webhookBody', () => {
  it('carries the public id and nothing else from our envelope', () => {
    const { data, ...envelope } = JSON.parse(
      webhookBody(
        event('order.dispatched', {
          orderId: 'o-1',
          reference: 'ORD-0000001',
          shipmentIds: ['s-1'],
        }),
      ),
    );
    expect(envelope).toEqual({
      id: 'c1a5f0de-6d2f-4f0e-9a43-7f7f4f1b2a90',
      type: 'order.dispatched',
      createdAt: '2026-07-14T09:31:07.000Z',
    });
    expect(data).toEqual({ orderId: 'o-1', shipmentIds: ['s-1'] });
  });

  it('leaves out fields that are only for us', () => {
    const body = webhookBody(
      event('shipment.status_changed', {
        reference: 'SHP-1',
        from: 'booked',
        to: 'picked_up',
        occurredAt: '2026-07-14T09:30:00.000Z',
        source: 'carrier:pronghorn',
      }),
    );
    expect(JSON.parse(body).data).toEqual({
      shipmentId: '5f6c3c1e-3c53-4a53-9d0c-0b2f0f0a7d10',
      reference: 'SHP-1',
      from: 'booked',
      to: 'picked_up',
      occurredAt: '2026-07-14T09:30:00.000Z',
    });
  });

  it.each([
    ['a second delivery', { deliveredBefore: true }, true],
    ['a first delivery', { deliveredBefore: false }, false],
    ['an event from before we had the field', {}, false],
  ])('always says whether it was delivered before: %s', (_, field, deliveredBefore) => {
    const payload = {
      reference: 'SHP-1',
      deliveredAt: '2026-08-18T14:05:00.000Z',
      legIds: ['leg-1'],
      promisedDate: '2026-08-18',
      ...field,
    };
    expect(JSON.parse(webhookBody(event('shipment.delivered', payload))).data).toEqual({
      shipmentId: '5f6c3c1e-3c53-4a53-9d0c-0b2f0f0a7d10',
      reference: 'SHP-1',
      deliveredAt: '2026-08-18T14:05:00.000Z',
      promisedDate: '2026-08-18',
      deliveredBefore,
    });
  });
});
