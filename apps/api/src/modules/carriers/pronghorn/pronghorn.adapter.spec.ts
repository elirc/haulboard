import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PronghornAdapter } from './pronghorn.adapter';

/** Only what the mock cannot do. The rest is in test/carriers, against the mock. */
describe('something new at Pronghorn', () => {
  let server: Server;
  let answer: object;
  let pronghorn: PronghornAdapter;

  beforeAll(async () => {
    server = createServer((_req, res) => res.end(JSON.stringify(answer)));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    pronghorn = new PronghornAdapter(
      { baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, apiKey: 'key' },
      { record: () => Promise.resolve() },
    );
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const event = {
    eventId: 'pxe_1',
    trackingNumber: 'PX123456789',
    status: 'DELIVERED',
    occurredAt: '2026-07-14T13:05:00Z',
    location: { city: 'Denver', region: 'CO' },
  };

  it('leaves out a service that we have no level for', async () => {
    const quote = { amountCents: 1240, currency: 'USD', transitDays: 4 };
    answer = { quotes: ['GROUND', 'DRONE'].map((service) => ({ ...quote, service })) };
    const place = { postalCode: '60607', country: 'US' };
    const rates = await pronghorn.getRates({ from: place, to: place, parcels: [] });
    expect(rates.map(({ service }) => service)).toEqual(['GROUND']);
  });

  it('leaves out a quote that it cannot read, and keeps the others', async () => {
    const quote = { service: 'GROUND', amountCents: 1240, currency: 'USD', transitDays: 4 };
    answer = { quotes: [{ ...quote, service: 'EXPRESS', amountCents: 28.9 }, quote] };
    const place = { postalCode: '60607', country: 'US' };
    const rates = await pronghorn.getRates({ from: place, to: place, parcels: [] });
    expect(rates.map(({ service }) => service)).toEqual(['GROUND']);
  });

  it('keeps an event with an unknown status, without a meaning', async () => {
    answer = { events: [{ ...event, status: 'AT_LOCKER', location: undefined }] };
    expect(await pronghorn.fetchTracking(['PX123456789'])).toEqual([
      {
        key: 'pxe_1',
        trackingNumber: 'PX123456789',
        code: 'AT_LOCKER',
        status: null,
        description: null,
        city: null,
        region: null,
        occurredAt: new Date('2026-07-14T13:05:00Z'),
      },
    ]);
  });

  it('skips an event that it cannot read, and keeps the others', async () => {
    const broken = { ...event, eventId: 'pxe_0', occurredAt: 'yesterday' };
    answer = { events: [broken, event] };
    const events = await pronghorn.fetchTracking(['PX123456789']);
    expect(events.map(({ key }) => key)).toEqual(['pxe_1']);
  });

  it.each([{ city: 'Denver' }, 'Denver, CO', 80202])(
    'keeps the status when the location is %j',
    async (location) => {
      answer = { events: [{ ...event, status: 'DELIVERED', location }] };
      expect(await pronghorn.fetchTracking(['PX123456789'])).toMatchObject([
        { key: 'pxe_1', status: 'delivered', city: null, region: null },
      ]);
    },
  );
});
