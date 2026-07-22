import { kestrelScanSchema, toCarrierEvent } from './kestrel.events';

const scan = { parcelRef: 'KC-7F3K9Q', code: 'DLV', ts: 1784034300, place: 'Denver CO' };
const read = (value: unknown) => toCarrierEvent(kestrelScanSchema.parse(value));

describe('a Kestrel scan', () => {
  it('becomes one of our events', () => {
    expect(read(scan)).toEqual({
      key: 'KC-7F3K9Q/DLV/1784034300',
      trackingNumber: 'KC-7F3K9Q',
      code: 'DLV',
      status: 'delivered',
      description: 'The parcel was delivered',
      city: 'Denver',
      region: 'CO',
      occurredAt: new Date('2026-07-14T13:05:00Z'),
    });
  });

  it.each([
    ['Des Moines IA', 'Des Moines', 'IA'],
    ['Joliet', 'Joliet', null],
    ['', null, null],
    [undefined, null, null],
    [{ city: 'Denver' }, null, null],
  ])('reads the place %j', (place, city, region) => {
    expect(read({ ...scan, place })).toMatchObject({ status: 'delivered', city, region });
  });

  it('keeps a code that we do not know, without a meaning', () => {
    expect(read({ ...scan, code: 'XYZ' })).toMatchObject({ code: 'XYZ', status: null });
  });
});
