import type { DomainEvent, DomainEventPayloads, DomainEventType } from '@haulboard/contracts';
import { driverReports } from './driver-reports';

function event<T extends DomainEventType>(type: T, payload: DomainEventPayloads[T]): DomainEvent {
  return {
    id: '1',
    publicId: 'public-1',
    type,
    version: 1,
    occurredAt: '2026-07-28T13:00:00.000Z',
    customerId: null,
    aggregate: { type: 'test', id: 'test' },
    correlationId: null,
    payload,
  };
}

describe('driverReports', () => {
  it('puts only the goods that were loaded at the warehouse on their way', () => {
    const startedAt = '2026-07-28T13:00:00.000Z';
    const reports = driverReports(
      event('route.started', {
        routeId: 'route',
        startedAt,
        stops: [
          { stopId: '1', legId: 'on the way', kind: 'pickup' },
          { stopId: '2', legId: 'loaded', kind: 'delivery' },
          { stopId: '3', legId: 'on the way', kind: 'delivery' },
        ],
      }),
    );
    expect(reports).toEqual([
      {
        legId: 'loaded',
        status: 'out_for_delivery',
        occurredAt: new Date(startedAt),
        source: 'driver',
      },
    ]);
  });

  it.each([
    ['pickup', 'picked_up'],
    ['delivery', 'delivered'],
  ] as const)('turns a completed %s into %s', (kind, status) => {
    const completedAt = '2026-07-28T14:00:00.000Z';
    const payload = { stopId: '1', legId: 'leg', kind, completedAt, podId: null };
    expect(driverReports(event('stop.completed', payload))).toEqual([
      { legId: 'leg', status, occurredAt: new Date(completedAt), source: 'driver' },
    ]);
  });

  it('keeps the reason of a failed stop', () => {
    const failedAt = '2026-07-28T14:00:00.000Z';
    const reason = 'Nobody was there to take the goods';
    const payload = { stopId: '1', legId: 'leg', kind: 'delivery' as const, failedAt, reason };
    expect(driverReports(event('stop.failed', payload))).toMatchObject([
      { legId: 'leg', status: 'exception', reason },
    ]);
  });
});
