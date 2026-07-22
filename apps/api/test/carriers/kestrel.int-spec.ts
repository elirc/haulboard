import { startKestrel } from '@haulboard/carrier-kestrel';
import { randomUUID } from 'node:crypto';
import { CarrierCallLog } from '../../src/modules/carriers/carrier-call-log';
import { CarrierError } from '../../src/modules/carriers/carrier-errors';
import type { ClientSettings } from '../../src/modules/carriers/http/carrier-http-client';
import { KestrelAdapter } from '../../src/modules/carriers/kestrel/kestrel.adapter';
import { runWithCorrelation } from '../../src/platform/http/correlation';
import { createTestApp, type TestApp } from '../support/app';

const rateRequest = (to = '60614') => ({
  from: { postalCode: '60607', country: 'US' },
  to: { postalCode: to, country: 'US' },
  parcels: [{ weightGrams: 2400, lengthMm: 300, widthMm: 200, heightMm: 150 }],
});
const labelRequest = (reference: string) => ({ ...rateRequest(), service: 'SAMEDAY', reference });

/** The adapter against the real mock, with the failures from docs/carriers switched on. */
describe('KestrelAdapter', () => {
  let t: TestApp;
  let mock: Awaited<ReturnType<typeof startKestrel>>;
  let now: Date;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    now = new Date('2026-07-14T13:00:00Z');
    mock = await startKestrel({
      now: () => now,
      holdMs: 0,
      webhooks: { retryDelaysMs: [] },
    });
  });
  afterEach(() => mock.close());

  const adapter = (settings: Partial<ClientSettings> = {}, clientSecret = 'dev-kestrel-secret') =>
    new KestrelAdapter(
      { baseUrl: mock.url, clientId: 'haulboard', clientSecret },
      t.app.get(CarrierCallLog),
      { timeoutMs: 1_000, backoffMs: 1, now: () => now.getTime(), ...settings },
    );
  /** An adapter that is signed in, for tests that switch on failures afterwards. */
  const signedIn = async (settings: Partial<ClientSettings> = {}) => {
    const kestrel = adapter(settings);
    await kestrel.getRates(rateRequest());
    return kestrel;
  };
  /** For tests in which most calls fail. */
  const patient: Partial<ClientSettings> = {
    timeoutMs: 100,
    attempts: 12,
    circuit: { failures: 1_000, openMs: 1 },
  };
  /** Runs the work and returns what it left in the call log. */
  const logged = async (work: () => Promise<unknown>) => {
    const correlationId = `test_${randomUUID()}`;
    await runWithCorrelation(correlationId, work);
    const rows = await t.prisma.carrierCall.findMany({
      where: { correlationId },
      orderBy: { id: 'asc' },
    });
    return rows.map(({ operation, outcome }) => `${operation} ${outcome}`);
  };

  describe('rates', () => {
    it('are translated into our service levels and cents', async () => {
      expect(await adapter().getRates(rateRequest())).toEqual([
        {
          service: 'SAMEDAY',
          serviceLevel: 'same_day',
          amountCents: 1840,
          currency: 'USD',
          transitHours: 6,
        },
        {
          service: 'NEXTDAY',
          serviceLevel: 'express',
          amountCents: 1260,
          currency: 'USD',
          transitHours: 24,
        },
      ]);
    });

    it('are empty where Kestrel does not go', async () => {
      expect(await adapter().getRates(rateRequest('97205'))).toEqual([]);
    });
  });

  describe('the token', () => {
    it('is shared by calls that start together', async () => {
      const kestrel = adapter();
      const calls = await logged(() =>
        Promise.all(Array.from({ length: 5 }, () => kestrel.getRates(rateRequest()))),
      );
      expect(calls.filter((call) => call === 'get_token ok')).toHaveLength(1);
      expect(calls.filter((call) => call === 'get_rates ok')).toHaveLength(5);
    });

    it('is replaced before it expires', async () => {
      const kestrel = await signedIn();
      now = new Date('2026-07-14T13:14:45Z');
      const calls = await logged(() => kestrel.getRates(rateRequest()));
      expect(calls).toEqual(['get_token ok', 'get_rates ok']);
    });

    it('is replaced once when Kestrel does not know it any more', async () => {
      const kestrel = await signedIn();
      mock.control.reset();
      const calls = await logged(() =>
        Promise.all(Array.from({ length: 5 }, () => kestrel.getRates(rateRequest()))),
      );
      expect(calls.filter((call) => call === 'get_token ok')).toHaveLength(1);
      expect(calls.filter((call) => call === 'get_rates rejected')).toHaveLength(5);
      expect(calls.filter((call) => call === 'get_rates ok')).toHaveLength(5);
    });

    it('is missing for now when the login is wrong or Kestrel is down', async () => {
      const refused = { kind: 'unavailable', temporary: true, mayHaveWorked: false };
      await expect(adapter({}, 'wrong').getRates(rateRequest())).rejects.toMatchObject({
        ...refused,
        retryAfterMs: 5 * 60_000,
      });
      mock.control.setFailures({ errorRate: 1 });
      await expect(adapter().getRates(rateRequest())).rejects.toMatchObject(refused);
    });
  });

  describe('labels', () => {
    it('are ready at once, and can be voided until collection', async () => {
      const kestrel = adapter();
      const label = await kestrel.createLabel(labelRequest('SHP-1-1'));
      expect(label).toEqual({
        trackingNumber: expect.stringMatching(/^KC-[A-Z2-9]{6}$/),
        status: 'ready',
        labelUrl: null,
      });
      const file = await kestrel.fetchLabel(label);
      expect(file).toMatchObject({ status: 'ready', contentType: 'application/pdf' });
      const { content } = file as { content: Buffer };
      expect(content.toString('latin1')).toMatch(/^%PDF-/);

      await kestrel.voidLabel(label.trackingNumber);
      await kestrel.voidLabel(label.trackingNumber);
      const { trackingNumber } = await kestrel.createLabel(labelRequest('SHP-1-2'));
      mock.control.advance(trackingNumber, 'COL');
      await expect(kestrel.voidLabel(trackingNumber)).rejects.toMatchObject({
        code: '-32009',
        temporary: false,
      });
    });

    it('are found again when a job asks twice', async () => {
      const first = await adapter().createLabel(labelRequest('SHP-1-1'));
      expect(await adapter().createLabel(labelRequest('SHP-1-1'))).toEqual(first);
      expect(mock.control.state().parcels).toHaveLength(1);
    });

    it('are bought once for each leg, however often the job has to come back', async () => {
      const kestrel = await signedIn(patient);
      mock.control.setFailures({ timeoutRate: 0.4, errorRate: 0.2, seed: 7 });
      /** As a queue does it: again after a temporary error, with the same reference. */
      const runJob = async (reference: string): Promise<string> => {
        for (let attempt = 1; ; attempt++) {
          try {
            return (await kestrel.createLabel(labelRequest(reference))).trackingNumber;
          } catch (error) {
            if (!(error instanceof CarrierError) || !error.temporary || attempt === 20) throw error;
          }
        }
      };
      const references = Array.from({ length: 8 }, (_, i) => `SHP-${i}-1`);
      const numbers: string[] = [];
      for (const reference of references) numbers.push(await runJob(reference));

      const { counters, parcels } = mock.control.state();
      expect(counters.timeouts).toBeGreaterThan(0);
      expect(counters.errors).toBeGreaterThan(0);
      expect(parcels.map(({ reference }) => reference)).toEqual(references);
      expect(parcels.map(({ trackingNumber }) => trackingNumber)).toEqual(numbers);
    });

    it('are in doubt when Kestrel does not say whether there is one already', async () => {
      const kestrel = adapter();
      mock.control.setFailures({ rateLimitPerMinute: 1 });
      await kestrel.getRates(rateRequest());
      await expect(kestrel.createLabel(labelRequest('SHP-1-1'))).rejects.toMatchObject({
        kind: 'rate_limited',
        mayHaveWorked: true,
      });
    });

    it('name the field that is wrong', async () => {
      const elsewhere = { ...labelRequest('SHP-1-1'), ...rateRequest('80202') };
      await expect(adapter().createLabel(elsewhere)).rejects.toMatchObject({
        code: '-32602',
        temporary: false,
        message: expect.stringContaining('product: Not available on this route'),
      });
    });
  });

  describe('an error with status 200', () => {
    it('is an outage when something broke upstream', async () => {
      const kestrel = await signedIn();
      mock.control.setFailures({ errorRate: 1 });
      const calls = await logged(() =>
        expect(kestrel.getRates(rateRequest())).rejects.toMatchObject({ kind: 'unavailable' }),
      );
      expect(calls).toEqual(Array(3).fill('get_rates unavailable'));
    });

    it('says how long to wait after too many calls', async () => {
      const kestrel = adapter();
      mock.control.setFailures({ rateLimitPerMinute: 1 });
      await kestrel.getRates(rateRequest());
      await expect(kestrel.getRates(rateRequest())).rejects.toMatchObject({
        kind: 'rate_limited',
        retryAfterMs: 60_000,
      });
    });
  });

  it('gives up on a call that is never answered', async () => {
    const kestrel = await signedIn({ timeoutMs: 100 });
    mock.control.setFailures({ timeoutRate: 1 });
    await expect(kestrel.fetchTracking(['KC-000000'])).rejects.toMatchObject({ kind: 'timeout' });
    expect(mock.control.state().counters.timeouts).toBe(3);
  });

  describe('tracking', () => {
    it('translates scans and skips parcels that Kestrel does not know', async () => {
      const kestrel = adapter();
      const { trackingNumber } = await kestrel.createLabel(labelRequest('SHP-1-1'));
      now = new Date('2026-07-14T13:05:00Z');
      mock.control.advance(trackingNumber, 'COL');
      expect(await kestrel.fetchTracking(['KC-000000', trackingNumber])).toEqual([
        {
          key: `${trackingNumber}/REG/${Date.parse('2026-07-14T13:00:00Z') / 1000}`,
          trackingNumber,
          code: 'REG',
          status: null,
          description: 'The parcel was registered',
          city: 'Joliet',
          region: 'IL',
          occurredAt: new Date('2026-07-14T13:00:00Z'),
        },
        {
          key: `${trackingNumber}/COL/${Date.parse('2026-07-14T13:05:00Z') / 1000}`,
          trackingNumber,
          code: 'COL',
          status: 'picked_up',
          description: 'Kestrel collected the parcel',
          city: 'Joliet',
          region: 'IL',
          occurredAt: new Date('2026-07-14T13:05:00Z'),
        },
      ]);
    });

    it('gets every scan although calls fail', async () => {
      const kestrel = await signedIn(patient);
      const { trackingNumber } = await kestrel.createLabel(labelRequest('SHP-1-1'));
      mock.control.advance(trackingNumber, 'DLV');
      mock.control.setFailures({ timeoutRate: 0.4, errorRate: 0.2, seed: 3 });
      for (let i = 0; i < 5; i++) {
        const events = await kestrel.fetchTracking([trackingNumber]);
        expect(new Set(events.map(({ key }) => key)).size).toBe(6);
      }
    });
  });
});
