import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PronghornAdapter } from './pronghorn.adapter';
import { toCarrierEvent } from './pronghorn.events';

/** Only what the mock cannot do. The rest is in test/carriers, against the mock. */
describe('something new at Pronghorn', () => {
  it('leaves out a service that we have no level for', async () => {
    const quote = { amountCents: 1240, currency: 'USD', transitDays: 4 };
    const quotes = ['GROUND', 'DRONE'].map((service) => ({ ...quote, service }));
    const server = createServer((_req, res) => res.end(JSON.stringify({ quotes })));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const adapter = new PronghornAdapter(
        { baseUrl, apiKey: 'key' },
        { record: () => Promise.resolve() },
      );
      const place = { postalCode: '60607', country: 'US' };
      const rates = await adapter.getRates({ from: place, to: place, parcels: [] });
      expect(rates.map(({ service }) => service)).toEqual(['GROUND']);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('keeps an event with an unknown status, without a meaning', () => {
    const event = toCarrierEvent({
      eventId: 'pxe_1',
      trackingNumber: 'PX123456789',
      status: 'AT_LOCKER',
      occurredAt: '2026-07-14T13:05:00Z',
    });
    expect(event).toMatchObject({ code: 'AT_LOCKER', status: null, description: null, city: null });
  });
});
