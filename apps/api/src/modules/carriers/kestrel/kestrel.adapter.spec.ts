import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { text } from 'node:stream/consumers';
import { KestrelAdapter } from './kestrel.adapter';

/** Only what the mock cannot do. The rest is in test/carriers, against the mock. */
describe('KestrelAdapter, against a server that says what we want', () => {
  const place = { postalCode: '60607', country: 'US' };
  const request = { from: place, to: place, parcels: [] };
  let server: Server;
  /** What the next calls answer: a `result` or an `error`. */
  let answer: (method: string) => object;
  let methods: string[];
  let kestrel: KestrelAdapter;

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      const body = await text(req);
      if (req.url === '/oauth/token') {
        res.end(JSON.stringify({ access_token: 'token', expires_in: 900 }));
        return;
      }
      const { id, method } = JSON.parse(body) as { id: string; method: string };
      methods.push(method);
      res.end(JSON.stringify({ jsonrpc: '2.0', id, ...answer(method) }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    kestrel = new KestrelAdapter(
      { baseUrl, clientId: 'haulboard', clientSecret: 'secret' },
      { record: () => Promise.resolve() },
      { backoffMs: 1 },
    );
  });
  beforeEach(() => {
    methods = [];
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  it('leaves out a rate that it cannot read, and keeps the others', async () => {
    const rate = { product: 'NEXTDAY', price: '12.60', currency: 'USD', etaHours: 24 };
    answer = () => ({ result: [{ ...rate, product: 'SAMEDAY', price: '7.5' }, rate] });
    const rates = await kestrel.getRates(request);
    expect(rates).toMatchObject([{ service: 'NEXTDAY', amountCents: 1260 }]);
  });

  it('does not say that it stays away from a route when all rates are unreadable', async () => {
    answer = () => ({ result: [{ product: 'NEXTDAY', price: 12.6 }] });
    await expect(kestrel.getRates(request)).rejects.toMatchObject({ kind: 'unavailable' });
    expect(methods).toEqual(['rates.list']);
  });

  it('does not take something else for a label', async () => {
    const content = Buffer.from('<html>').toString('base64');
    answer = () => ({ result: { format: 'PDF', content } });
    await expect(kestrel.fetchLabel({ trackingNumber: 'KC-7F3K9Q' })).rejects.toMatchObject({
      kind: 'unavailable',
    });
  });

  it('creates once, and leaves the next try to the job', async () => {
    const upstream = { error: { code: -32000, message: 'upstream' } };
    answer = (method) => (method === 'parcels.find' ? { result: null } : upstream);
    const booking = { ...request, service: 'SAMEDAY', reference: 'SHP-1-1' };
    await expect(kestrel.createLabel(booking)).rejects.toMatchObject({
      kind: 'unavailable',
      mayHaveWorked: true,
    });
    expect(methods).toEqual(['parcels.find', 'parcels.create']);
  });
});
