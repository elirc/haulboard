import {
  startWebhookReceiver,
  type RunningCarrier,
  type WebhookReceiver,
} from '@haulboard/carrier-kit';
import { createHmac } from 'node:crypto';
import { startKestrel, type KestrelOptions } from './kestrel';

const route = (to = '60614') => ({
  from: { postcode: '60607', country: 'US' },
  to: { postcode: to, country: 'US' },
  parcels: [{ kg: 2.4, cm: [30, 20, 15] }],
});
const order = { ...route(), product: 'SAMEDAY', clientRef: 'SHP-00012345-1' };

interface RpcAnswer {
  jsonrpc: string;
  id: number;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}
interface Created {
  parcelRef: string;
  state: string;
}
interface Scan {
  parcelRef: string;
  code: string;
  ts: number;
  place: string;
}

describe('Kestrel Courier', () => {
  let kestrel: RunningCarrier;
  let token: string;
  let now: Date;

  const requestToken = (secret = 'dev-kestrel-secret') =>
    fetch(`${kestrel.url}/oauth/token`, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: 'haulboard',
        client_secret: secret,
      }),
    });
  /** Starts Kestrel, signs in, and only then switches on the failures. */
  const start = async ({ failures, ...options }: KestrelOptions = {}) => {
    kestrel = await startKestrel({ now: () => now, ...options });
    ({ access_token: token } = (await (await requestToken()).json()) as { access_token: string });
    if (failures) kestrel.control.setFailures(failures);
  };
  const post = async (body: string, signal?: AbortSignal) => {
    const answer = await fetch(`${kestrel.url}/rpc`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body,
      signal,
    });
    expect(answer.status).toBe(200);
    return (await answer.json()) as RpcAnswer;
  };
  const call = (method: string, params: unknown, signal?: AbortSignal) =>
    post(JSON.stringify({ jsonrpc: '2.0', id: 7, method, params }), signal);
  const create = async (params: object = order) =>
    (await call('parcels.create', params)).result as Created;

  beforeEach(() => {
    now = new Date('2026-07-14T13:00:00Z');
  });
  afterEach(() => kestrel.close());

  describe('tokens', () => {
    it('last 15 minutes', async () => {
      await start();
      now = new Date('2026-07-14T13:14:59Z');
      expect(await call('rates.list', route())).toMatchObject({ id: 7, jsonrpc: '2.0' });
      now = new Date('2026-07-14T13:15:00Z');
      expect(await call('rates.list', route())).toMatchObject({ id: 7, error: { code: -32001 } });
    });

    it('need the right secret', async () => {
      await start();
      expect((await requestToken('wrong')).status).toBe(401);
    });

    it('are given out 10 times a minute', async () => {
      await start();
      for (let i = 0; i < 9; i++) expect((await requestToken()).status).toBe(200);
      const refused = await requestToken();
      expect(refused.status).toBe(429);
      expect(refused.headers.get('Retry-After')).toBe('60');
    });

    it('do not count towards the limit for calls', async () => {
      await start({ failures: { rateLimitPerMinute: 1 } });
      expect((await requestToken()).status).toBe(200);
      expect((await call('rates.list', route())).error).toBeUndefined();
    });
  });

  describe('rates', () => {
    it.each([
      [
        'same day and next day in one region',
        '60614',
        [
          { product: 'SAMEDAY', price: '18.40', currency: 'USD', etaHours: 6 },
          { product: 'NEXTDAY', price: '12.60', currency: 'USD', etaHours: 24 },
        ],
      ],
      [
        'only next day a little further',
        '80202',
        [{ product: 'NEXTDAY', price: '15.60', currency: 'USD', etaHours: 24 }],
      ],
      ['nothing beyond', '97205', []],
    ])('offer %s', async (_case, to, rates) => {
      await start();
      expect((await call('rates.list', route(to))).result).toEqual(rates);
    });
  });

  describe('parcels', () => {
    it('are created again when the call is repeated', async () => {
      await start();
      const first = await create();
      expect(first).toEqual({
        parcelRef: expect.stringMatching(/^KC-[A-Z2-9]{6}$/),
        state: 'REGISTERED',
      });
      expect((await create()).parcelRef).not.toBe(first.parcelRef);
    });

    it('can be found by clientRef after a call that was never answered', async () => {
      await start({ failures: { timeoutRate: 1 } });
      const refs = Array.from({ length: 12 }, (_, i) => `SHP-${i}`);
      for (const clientRef of refs) {
        const lost = call('parcels.create', { ...order, clientRef }, AbortSignal.timeout(100));
        await expect(lost).rejects.toThrow();
      }
      kestrel.control.setFailures({ timeoutRate: 0 });

      const { parcels } = kestrel.control.state();
      const created = new Map(parcels.map((item) => [item.reference, item.trackingNumber]));
      expect(created.size).toBeGreaterThan(0);
      expect(created.size).toBeLessThan(refs.length);
      for (const clientRef of refs) {
        const parcelRef = created.get(clientRef);
        expect((await call('parcels.find', { clientRef })).result).toEqual(
          parcelRef ? { parcelRef, state: 'REGISTERED' } : null,
        );
      }
    });

    it('are not found once they are cancelled', async () => {
      await start();
      const { parcelRef } = await create();
      const second = await create();
      expect((await call('parcels.cancel', { parcelRef })).result).toEqual({ state: 'CANCELLED' });
      const { clientRef } = order;
      expect((await call('parcels.find', { clientRef })).result).toEqual(second);
    });

    it('cannot be cancelled after collection', async () => {
      await start();
      const { parcelRef } = await create();
      kestrel.control.advance(parcelRef, 'COL');
      expect((await call('parcels.cancel', { parcelRef })).error?.code).toBe(-32009);
    });

    it('have a PDF label in base64', async () => {
      await start();
      const { parcelRef } = await create();
      const { result } = await call('parcels.label', { parcelRef });
      const { format, content } = result as { format: string; content: string };
      expect(format).toBe('PDF');
      const pdf = Buffer.from(content, 'base64').toString('latin1');
      expect(pdf).toMatch(/^%PDF-/);
      expect(pdf).toContain(parcelRef);
    });

    it('list their scans, oldest first', async () => {
      await start();
      const { parcelRef } = await create();
      now = new Date('2026-07-14T13:05:00Z');
      kestrel.control.advance(parcelRef, 'COL');
      expect((await call('parcels.track', { parcelRef })).result).toEqual({
        scans: [
          { parcelRef, code: 'REG', ts: 1784034000, place: 'Joliet IL' },
          { parcelRef, code: 'COL', ts: 1784034300, place: 'Joliet IL' },
        ],
      });
    });
  });

  describe('errors, all with status 200', () => {
    it.each([
      ['text that is not JSON', 'hello', -32700, null],
      ['a call without a method', '{"jsonrpc":"2.0","id":3}', -32600, 3],
      ['an unknown method', '{"jsonrpc":"2.0","id":3,"method":"parcels.lose"}', -32601, 3],
      ['missing params', '{"jsonrpc":"2.0","id":3,"method":"rates.list"}', -32602, 3],
      [
        'an unknown parcel',
        '{"jsonrpc":"2.0","id":3,"method":"parcels.track","params":{"parcelRef":"KC-1"}}',
        -32004,
        3,
      ],
    ])('refuse %s', async (_case, body, code, id) => {
      await start();
      expect(await post(body)).toMatchObject({ jsonrpc: '2.0', id, error: { code } });
    });

    it('refuse a product that the route does not have', async () => {
      await start();
      const answer = await call('parcels.create', { ...order, ...route('80202') });
      expect(answer.error).toMatchObject({
        code: -32602,
        data: { fields: [{ field: 'product' }] },
      });
    });

    it('report an outage and a rate limit', async () => {
      await start({ failures: { errorRate: 1 } });
      expect(await call('rates.list', route())).toEqual({
        jsonrpc: '2.0',
        id: 7,
        error: { code: -32000, message: 'upstream' },
      });

      kestrel.control.setFailures({ errorRate: 0, rateLimitPerMinute: 1 });
      await call('rates.list', route());
      now = new Date('2026-07-14T13:00:58Z');
      expect((await call('rates.list', route())).error).toMatchObject({
        code: -32029,
        data: { retryAfterMs: 2000 },
      });
    });
  });

  describe('webhooks', () => {
    let receiver: WebhookReceiver;

    beforeEach(async () => {
      receiver = await startWebhookReceiver();
    });
    afterEach(() => receiver.close());

    const batches = () =>
      receiver.received.map(({ body }) => JSON.parse(body) as { batch: string; scans: Scan[] });
    const codes = () => batches().map(({ scans }) => scans.map(({ code }) => code));
    /** Books quietly, so that the first webhook is about the next step. */
    const createQuietly = async () => {
      await start({ webhooks: { retryDelaysMs: [1, 1, 1] } });
      const { parcelRef } = await create();
      kestrel.control.sendWebhooksTo(receiver.url);
      return parcelRef;
    };

    it('carry a batch of scans and a digest of the raw body', async () => {
      const parcelRef = await createQuietly();
      kestrel.control.advance(parcelRef, 'DLV');
      await kestrel.control.flush();

      expect(codes()).toEqual([['COL', 'HUB', 'HUB', 'OFD', 'DLV']]);
      const [{ batch, scans }] = batches() as [{ batch: string; scans: Scan[] }];
      expect(batch).toMatch(/^b_20260714_/);
      const { result } = await call('parcels.track', { parcelRef });
      expect((result as { scans: Scan[] }).scans.slice(1)).toEqual(scans);

      const { headers, body } = receiver.received[0]!;
      const digest = createHmac('sha256', 'dev-kestrel-webhook-secret')
        .update(body)
        .digest('base64');
      expect(headers['x-kestrel-digest']).toBe(`sha256=${digest}`);
    });

    it('are grouped differently when they are retried, under a new name', async () => {
      const parcelRef = await createQuietly();
      receiver.answerWith((count) => (count === 1 ? 500 : 200));
      kestrel.control.advance(parcelRef, 'DLV');
      await kestrel.control.flush();
      expect(codes()).toEqual([
        ['COL', 'HUB', 'HUB', 'OFD', 'DLV'],
        ['COL', 'HUB', 'HUB'],
        ['OFD', 'DLV'],
      ]);
      expect(new Set(batches().map(({ batch }) => batch)).size).toBe(3);
    });

    it('can repeat every scan, in the same batch or a later one', async () => {
      const parcelRef = await createQuietly();
      kestrel.control.setFailures({ duplicateEventRate: 1 });
      kestrel.control.advance(parcelRef, 'DLV');
      await kestrel.control.flush();

      const seen = new Map<string, number>();
      for (const { parcelRef: ref, code, ts } of batches().flatMap(({ scans }) => scans)) {
        const key = `${ref} ${code} ${ts}`;
        seen.set(key, (seen.get(key) ?? 0) + 1);
      }
      expect([...seen.values()]).toEqual([2, 2, 2, 2, 2]);
    });

    it('can bring an earlier scan in a later batch', async () => {
      const parcelRef = await createQuietly();
      kestrel.control.setFailures({ outOfOrderRate: 1 });
      kestrel.control.advance(parcelRef, 'HUB');
      await kestrel.control.flush();
      expect(codes()).toEqual([['HUB'], ['COL']]);
    });
  });
});
