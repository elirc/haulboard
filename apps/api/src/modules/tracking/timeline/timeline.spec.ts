import type { ShipmentHistoryEntry, ShipmentStatus } from '@haulboard/contracts';
import { mergeTimeline, type Scan } from './timeline';

const at = (time: string) => `2026-09-01T${time}:00.000Z`;

let nextId = 1;
const status = (
  to: ShipmentStatus,
  time: string,
  changes: Partial<ShipmentHistoryEntry> = {},
): ShipmentHistoryEntry => ({
  id: String(nextId++),
  from: null,
  to,
  source: 'carrier:pronghorn',
  reason: null,
  occurredAt: at(time),
  recordedAt: at(time),
  ...changes,
});
const scan = (scanned: ShipmentStatus | null, time: string, changes: Partial<Scan> = {}): Scan => ({
  id: BigInt(nextId++),
  carrierId: 'pronghorn',
  status: scanned,
  description: 'Scanned',
  city: 'Denver',
  region: 'CO',
  occurredAt: new Date(at(time)),
  receivedAt: new Date(at(time)),
  ...changes,
});

describe('mergeTimeline', () => {
  it('sorts by the time that something happened, not by when we heard of it', () => {
    const history = [status('booked', '08:00', { source: 'user' }), status('in_transit', '12:00')];
    const scans = [
      scan('in_transit', '12:00', { description: 'On its way' }),
      scan('picked_up', '09:00', { description: 'Picked up', receivedAt: new Date(at('13:00')) }),
    ];
    expect(mergeTimeline(history, scans)).toMatchObject([
      { status: 'booked', text: null, place: null, source: 'user' },
      { status: null, text: 'Picked up', occurredAt: at('09:00'), recordedAt: at('13:00') },
      { status: 'in_transit', text: 'On its way', place: 'Denver, CO' },
    ]);
  });

  it('joins a hand-over with the status that it gave the shipment', () => {
    const entries = mergeTimeline([status('in_transit', '10:00')], [scan('delivered', '10:00')]);
    expect(entries).toMatchObject([{ status: 'in_transit', text: 'Scanned' }]);
  });

  it('finds the right scan when a carrier rounds its times to the minute', () => {
    const history = [status('picked_up', '10:00'), status('in_transit', '10:00')];
    const scans = [
      scan('in_transit', '10:00', { description: 'On its way' }),
      scan('picked_up', '10:00', { description: 'Picked up' }),
    ];
    expect(mergeTimeline(history, scans)).toMatchObject([
      { status: 'picked_up', text: 'Picked up' },
      { status: 'in_transit', text: 'On its way' },
    ]);
  });

  it('keeps a scan of another carrier, or without a status, on its own', () => {
    const history = [status('picked_up', '10:00')];
    const scans = [scan('delivered', '10:00', { carrierId: 'kestrel' }), scan(null, '10:00')];
    const entries = mergeTimeline(history, scans);
    expect(entries.map((entry) => [entry.status, entry.source])).toEqual([
      ['picked_up', 'carrier:pronghorn'],
      [null, 'carrier:kestrel'],
      [null, 'carrier:pronghorn'],
    ]);
  });

  it('says a reason once, and leaves out a place that nobody knows', () => {
    const reason = 'Nobody was at home';
    const history = [status('exception', '10:00', { reason })];
    const scans = [scan('exception', '10:00', { description: reason, city: null, region: null })];
    expect(mergeTimeline(history, scans)).toMatchObject([
      { status: 'exception', text: reason, place: null },
    ]);
  });

  it('gives every entry an id of its own', () => {
    const entries = mergeTimeline(
      [status('picked_up', '10:00', { id: '7' })],
      [scan(null, '11:00', { id: 7n })],
    );
    expect(entries.map(({ id }) => id)).toEqual(['status-7', 'scan-7']);
  });
});
