import { startTidewater } from '@haulboard/carrier-tidewater';
import { randomUUID } from 'node:crypto';
import { CarrierCallLog } from '../../src/modules/carriers/carrier-call-log';
import type { ClientSettings } from '../../src/modules/carriers/http/carrier-http-client';
import { TidewaterAdapter } from '../../src/modules/carriers/tidewater/tidewater.adapter';
import { runWithCorrelation } from '../../src/platform/http/correlation';
import { createTestApp, type TestApp } from '../support/app';

const rateRequest = {
  from: { postalCode: '60607', country: 'US' },
  to: { postalCode: '80202', country: 'US' },
  parcels: [{ weightGrams: 240_500, lengthMm: 1200, widthMm: 800, heightMm: 1000 }],
};
const labelRequest = (reference: string) => ({ ...rateRequest, service: 'LTL-STD', reference });

/** The adapter against the real mock, with the failures from docs/carriers switched on. */
describe('TidewaterAdapter', () => {
  let t: TestApp;
  let mock: Awaited<ReturnType<typeof startTidewater>>;
  let now: Date;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    now = new Date('2026-07-14T18:00:00Z');
    mock = await startTidewater({ now: () => now, holdMs: 0 });
  });
  afterEach(() => mock.close());

  const adapter = (settings: Partial<ClientSettings> = {}, password = 'dev-tidewater-password') =>
    new TidewaterAdapter(
      { baseUrl: mock.url, user: 'haulboard', password },
      t.app.get(CarrierCallLog),
      { timeoutMs: 1_000, backoffMs: 1, ...settings },
    );
  /** For tests in which most calls fail. */
  const patient: Partial<ClientSettings> = {
    timeoutMs: 100,
    attempts: 12,
    circuit: { failures: 1_000, openMs: 1 },
  };

  it('translates rates into our service levels, cents and hours', async () => {
    expect(await adapter().getRates(rateRequest)).toEqual([
      {
        service: 'LTL-STD',
        serviceLevel: 'economy',
        amountCents: 18420,
        currency: 'USD',
        transitHours: 120,
      },
      {
        service: 'LTL-PRI',
        serviceLevel: 'standard',
        amountCents: 25175,
        currency: 'USD',
        transitHours: 72,
      },
    ]);
  });

  describe('labels', () => {
    it('are pending first and ready a few seconds later', async () => {
      const tidewater = adapter();
      const label = await tidewater.createLabel(labelRequest('SHP-1-1'));
      expect(label).toEqual({
        trackingNumber: expect.stringMatching(/^TW-\d{10}$/),
        status: 'pending',
        labelUrl: null,
      });
      expect(await tidewater.fetchLabel(label)).toEqual({ status: 'pending' });

      now = new Date('2026-07-14T18:00:03Z');
      const file = await tidewater.fetchLabel(label);
      expect(file).toMatchObject({ status: 'ready', contentType: 'application/pdf' });
      expect(await tidewater.createLabel(labelRequest('SHP-1-1'))).toEqual({
        ...label,
        status: 'ready',
      });
    });

    it('are bought once for each leg, however often a call has to be repeated', async () => {
      mock.control.setFailures({ timeoutRate: 0.4, errorRate: 0.2, seed: 7 });
      const tidewater = adapter(patient);
      const references = Array.from({ length: 8 }, (_, i) => `SHP-${i}-1`);
      const numbers: string[] = [];
      for (const reference of references) {
        numbers.push((await tidewater.createLabel(labelRequest(reference))).trackingNumber);
      }

      const { counters, parcels } = mock.control.state();
      expect(counters.timeouts).toBeGreaterThan(0);
      expect(counters.errors).toBeGreaterThan(0);
      expect(parcels.map(({ reference }) => reference)).toEqual(references);
      expect(parcels.map(({ trackingNumber }) => trackingNumber)).toEqual(numbers);
    });

    it('cannot be bought again with the reference of a voided one', async () => {
      const tidewater = adapter();
      const label = await tidewater.createLabel(labelRequest('SHP-1-1'));
      await tidewater.voidLabel(label.trackingNumber);
      await tidewater.voidLabel(label.trackingNumber);

      await expect(tidewater.createLabel(labelRequest('SHP-1-1'))).rejects.toMatchObject({
        code: 'REFERENCE_USED',
        temporary: false,
      });
      await expect(tidewater.fetchLabel(label)).rejects.toMatchObject({ code: 'LABEL_CANCELLED' });
      const replacement = await tidewater.createLabel(labelRequest('SHP-1-2'));
      expect(replacement.trackingNumber).not.toBe(label.trackingNumber);
    });

    it('cannot be voided after pickup', async () => {
      const tidewater = adapter();
      const { trackingNumber } = await tidewater.createLabel(labelRequest('SHP-1-1'));
      mock.control.advance(trackingNumber, 'AF');
      await expect(tidewater.voidLabel(trackingNumber)).rejects.toMatchObject({
        code: 'VAL-005',
        temporary: false,
      });
    });

    it('keep a reference with characters that mean something in XML', async () => {
      await adapter().createLabel(labelRequest('A&B <"1">'));
      expect(mock.control.state().parcels).toMatchObject([{ reference: 'A&B <"1">' }]);
    });
  });

  describe('a fault with status 200', () => {
    it('is an outage when the host is down', async () => {
      mock.control.setFailures({ errorRate: 1 });
      const correlationId = `test_${randomUUID()}`;
      await runWithCorrelation(correlationId, () =>
        expect(adapter().getRates(rateRequest)).rejects.toMatchObject({
          kind: 'unavailable',
          mayHaveWorked: true,
        }),
      );
      const rows = await t.prisma.carrierCall.findMany({ where: { correlationId } });
      expect(rows).toHaveLength(3);
      expect(rows[0]).toMatchObject({
        carrierId: 'tidewater',
        operation: 'get_rates',
        outcome: 'unavailable',
        httpStatus: 200,
      });
    });

    it('means a full minute of waiting when there were too many calls', async () => {
      mock.control.setFailures({ rateLimitPerMinute: 1 });
      const tidewater = adapter();
      await tidewater.getRates(rateRequest);
      await expect(tidewater.getRates(rateRequest)).rejects.toMatchObject({
        kind: 'rate_limited',
        retryAfterMs: 60_000,
      });
      expect(mock.control.state().counters.calls).toBe(2);
    });

    it('is a rejection when the request is wrong', async () => {
      const nowhere = { ...rateRequest, to: { postalCode: '', country: 'US' } };
      await expect(adapter().getRates(nowhere)).rejects.toMatchObject({
        code: 'VAL-002',
        message: expect.stringContaining('Destination/zip'),
      });
    });

    it('can be repaired when it is about the password', async () => {
      await expect(adapter({}, 'wrong').getRates(rateRequest)).rejects.toMatchObject({
        kind: 'unavailable',
        temporary: true,
        mayHaveWorked: false,
        retryAfterMs: 5 * 60_000,
      });
      // The contract says not to repeat it.
      expect(mock.control.state().counters.calls).toBe(1);
    });
  });

  describe('tracking', () => {
    const book = async (reference = 'SHP-1-1') =>
      (await adapter().createLabel(labelRequest(reference))).trackingNumber;

    it('reads local times in Chicago', async () => {
      const trackingNumber = await book();
      now = new Date('2026-07-14T18:10:00Z');
      mock.control.advance(trackingNumber, 'AF');
      const events = await adapter().fetchTracking([trackingNumber]);
      expect(events).toHaveLength(2);
      expect(events).toContainEqual({
        key: expect.any(String),
        trackingNumber,
        code: 'AF',
        status: 'picked_up',
        description: 'Tidewater picked up the goods',
        city: 'Joliet',
        region: 'IL',
        occurredAt: new Date('2026-07-14T18:10:00Z'),
      });
    });

    it('asks only for what was recorded since the last time', async () => {
      const trackingNumber = await book();
      now = new Date('2026-07-14T19:30:20Z');
      mock.control.advance(trackingNumber, 'AF');
      const codesSince = async (since: string) =>
        (await adapter().fetchTracking([trackingNumber], new Date(since))).map(({ code }) => code);
      expect(await codesSince('2026-07-14T19:30:50Z')).toEqual(['AF']);
      expect(await codesSince('2026-07-14T19:31:00Z')).toEqual([]);
    });

    it('sends more than 50 numbers in groups, and skips the ones it does not know', async () => {
      const trackingNumber = await book();
      const unknown = Array.from({ length: 60 }, (_, i) => `TW-${i}`);
      const callsBefore = mock.control.state().counters.calls;
      const events = await adapter().fetchTracking([...unknown, trackingNumber]);
      expect(events.map(({ trackingNumber: number }) => number)).toEqual([trackingNumber]);
      expect(mock.control.state().counters.calls).toBe(callsBefore + 2);
    });

    it('gets every event although calls fail', async () => {
      const trackingNumber = await book();
      mock.control.advance(trackingNumber, 'D1');
      mock.control.setFailures({ timeoutRate: 0.4, errorRate: 0.2, seed: 3 });
      for (let i = 0; i < 5; i++) {
        const events = await adapter(patient).fetchTracking([trackingNumber]);
        expect(new Set(events.map(({ key }) => key)).size).toBe(7);
      }
    });
  });
});
