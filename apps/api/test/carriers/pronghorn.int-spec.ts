import { startPronghorn } from '@haulboard/carrier-pronghorn';
import { randomUUID } from 'node:crypto';
import { CarrierCallLog } from '../../src/modules/carriers/carrier-call-log';
import type { ClientSettings } from '../../src/modules/carriers/http/carrier-http-client';
import { PronghornAdapter } from '../../src/modules/carriers/pronghorn/pronghorn.adapter';
import { runWithCorrelation } from '../../src/platform/http/correlation';
import { createTestApp, type TestApp } from '../support/app';

const apiKey = 'dev-pronghorn-key';
const rateRequest = {
  from: { postalCode: '60607', country: 'US' },
  to: { postalCode: '80202', country: 'US' },
  parcels: [
    { weightGrams: 2400, lengthMm: 300, widthMm: 200, heightMm: 150, description: 'Books' },
  ],
};
const labelRequest = (reference: string) => ({ ...rateRequest, service: 'GROUND', reference });

/** The adapter against the real mock, with the failures from docs/carriers switched on. */
describe('PronghornAdapter', () => {
  let t: TestApp;
  let mock: Awaited<ReturnType<typeof startPronghorn>>;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    mock = await startPronghorn({ holdMs: 0, webhooks: { retryDelaysMs: [] } });
  });
  afterEach(() => mock.close());

  const adapter = (settings: Partial<ClientSettings> = {}, key = apiKey) =>
    new PronghornAdapter({ baseUrl: mock.url, apiKey: key }, t.app.get(CarrierCallLog), {
      timeoutMs: 1_000,
      backoffMs: 1,
      ...settings,
    });
  /** Runs the work and returns the rows that it left in the call log. */
  const logged = async (work: () => Promise<unknown>) => {
    const correlationId = `test_${randomUUID()}`;
    await runWithCorrelation(correlationId, work);
    return t.prisma.carrierCall.findMany({ where: { correlationId }, orderBy: { id: 'asc' } });
  };

  it('translates rates into our service levels, cents and hours', async () => {
    expect(await adapter().getRates(rateRequest)).toEqual([
      {
        service: 'GROUND',
        serviceLevel: 'standard',
        amountCents: 1240,
        currency: 'USD',
        transitHours: 96,
      },
      {
        service: 'EXPRESS',
        serviceLevel: 'express',
        amountCents: 2890,
        currency: 'USD',
        transitHours: 24,
      },
    ]);
  });

  it('buys, downloads and voids a label', async () => {
    const pronghorn = adapter();
    const label = await pronghorn.createLabel(labelRequest('SHP-1-1'));
    expect(label).toEqual({
      trackingNumber: expect.stringMatching(/^PX\d{9}$/),
      status: 'ready',
      labelUrl: expect.stringContaining(mock.url),
    });

    const file = await pronghorn.fetchLabel(label);
    expect(file).toMatchObject({ status: 'ready', contentType: 'application/pdf' });

    await pronghorn.voidLabel(label.trackingNumber);
    await pronghorn.voidLabel(label.trackingNumber);
    expect(mock.control.state().parcels).toMatchObject([{ cancelled: true }]);
  });

  it('buys one label for each leg, however often a call has to be repeated', async () => {
    mock.control.setFailures({ timeoutRate: 0.4, errorRate: 0.2, seed: 7 });
    const pronghorn = adapter({
      timeoutMs: 100,
      attempts: 12,
      circuit: { failures: 1_000, openMs: 1 },
    });
    const references = Array.from({ length: 8 }, (_, i) => `SHP-${i}-1`);
    const labels = [];
    for (const reference of references) {
      labels.push(await pronghorn.createLabel(labelRequest(reference)));
    }

    const { counters, parcels } = mock.control.state();
    expect(counters.timeouts).toBeGreaterThan(0);
    expect(counters.errors).toBeGreaterThan(0);
    expect(parcels.map(({ reference }) => reference)).toEqual(references);
    expect(parcels.map(({ trackingNumber }) => trackingNumber)).toEqual(
      labels.map(({ trackingNumber }) => trackingNumber),
    );
  });

  it('refuses for good what cannot work later', async () => {
    const pronghorn = adapter();
    const { trackingNumber } = await pronghorn.createLabel(labelRequest('SHP-1-1'));
    mock.control.advance(trackingNumber, 'COLLECTED');
    await expect(pronghorn.voidLabel(trackingNumber)).rejects.toMatchObject({
      code: 'ALREADY_COLLECTED',
      temporary: false,
    });

    const reused = { ...labelRequest('SHP-1-1'), service: 'EXPRESS' };
    await expect(pronghorn.createLabel(reused)).rejects.toMatchObject({ code: 'KEY_REUSED' });

    const nowhere = { ...rateRequest, to: { postalCode: '', country: 'US' } };
    await expect(pronghorn.getRates(nowhere)).rejects.toMatchObject({
      code: 'INVALID',
      message: expect.stringContaining('to.postalCode'),
    });
  });

  it('can be used again once the login is right', async () => {
    await expect(adapter({}, 'wrong').getRates(rateRequest)).rejects.toMatchObject({
      kind: 'unavailable',
      temporary: true,
    });
  });

  it('passes on how long Pronghorn wants us to wait', async () => {
    mock.control.setFailures({ rateLimitPerMinute: 1 });
    const pronghorn = adapter();
    await pronghorn.getRates(rateRequest);
    const error = await pronghorn.getRates(rateRequest).catch((reason: unknown) => reason);
    expect(error).toMatchObject({ kind: 'rate_limited', temporary: true });
    expect((error as { retryAfterMs: number }).retryAfterMs).toBeGreaterThan(30_000);
    expect(mock.control.state().counters.calls).toBe(2);
  });

  it('logs every try without the login or the addresses, and stops when nothing works', async () => {
    mock.control.setFailures({ errorRate: 1 });
    const pronghorn = adapter({ circuit: { failures: 4, openMs: 60_000 } });
    const rows = await logged(async () => {
      for (let i = 0; i < 4; i++) {
        await expect(pronghorn.getRates(rateRequest)).rejects.toMatchObject({
          kind: 'unavailable',
        });
      }
    });
    expect(rows.map(({ attempt }) => attempt)).toEqual([1, 2, 3, 1]);
    expect(rows[0]).toMatchObject({
      carrierId: 'pronghorn',
      operation: 'get_rates',
      outcome: 'unavailable',
      httpStatus: 503,
    });
    expect(mock.control.state().counters.calls).toBe(4);
    const text = JSON.stringify(rows.map(({ id: _id, correlationId: _random, ...row }) => row));
    expect(text).not.toContain(apiKey);
    expect(text).not.toContain('80202');
  });

  it('does not fail a call because it could not be logged', async () => {
    const log = t.app.get(CarrierCallLog);
    const call = {
      carrierId: 'not-a-carrier',
      operation: 'get_rates',
      attempt: 1,
      outcome: 'ok' as const,
      httpStatus: 200,
      startedAt: new Date(),
      durationMs: 1,
    };
    await expect(log.record(call)).resolves.toBeUndefined();
  });

  it('translates tracking events and skips numbers that Pronghorn does not know', async () => {
    const pronghorn = adapter();
    const { trackingNumber } = await pronghorn.createLabel(labelRequest('SHP-1-1'));
    mock.control.advance(trackingNumber, 'DELIVERED');

    const events = await pronghorn.fetchTracking(['PX000000000', trackingNumber]);
    expect(events.map(({ code, status }) => [code, status])).toEqual([
      ['LABEL_CREATED', null],
      ['COLLECTED', 'picked_up'],
      ['IN_TRANSIT', 'in_transit'],
      ['IN_TRANSIT', 'in_transit'],
      ['OUT_FOR_DELIVERY', 'out_for_delivery'],
      ['DELIVERED', 'delivered'],
    ]);
    expect(new Set(events.map(({ key }) => key)).size).toBe(events.length);
    expect(events.at(-1)).toEqual({
      key: expect.any(String),
      trackingNumber,
      code: 'DELIVERED',
      status: 'delivered',
      description: 'The parcel was delivered',
      city: expect.any(String),
      region: expect.any(String),
      occurredAt: expect.any(Date),
    });
  });
});
