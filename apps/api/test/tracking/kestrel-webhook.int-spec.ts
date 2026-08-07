import { signKestrel, startKestrel } from '@haulboard/carrier-kestrel';
import { randomUUID } from 'node:crypto';
import { CarrierCallLog } from '../../src/modules/carriers/carrier-call-log';
import { KestrelAdapter } from '../../src/modules/carriers/kestrel/kestrel.adapter';
import { createTestApp, type TestApp } from '../support/app';
import { bookedShipment } from '../support/shipments';

const PATH = '/webhooks/carriers/kestrel';
const SECRET = 'dev-kestrel-webhook-secret';

/** Kestrel counts in whole seconds. After the booking, because older scans change nothing. */
const later = (seconds = 1) => Math.floor(Date.now() / 1000) + seconds;
const unique = (prefix: string) => `${prefix}${randomUUID().slice(0, 8).toUpperCase()}`;

describe('Kestrel webhooks', () => {
  let t: TestApp;
  let customerId: string;

  beforeAll(async () => {
    t = await createTestApp({ consumers: ['shipments'] });
    // The mock sends real requests, so the application needs a port.
    await t.app.listen(0, '127.0.0.1');
    ({ id: customerId } = await t.createCustomer());
  });
  afterAll(() => t.close());

  /** A booked shipment that Kestrel carries. */
  const booked = async (trackingNumber: string | null = unique('KC-')) => {
    const { id, legIds } = await bookedShipment(t, customerId, ['kestrel']);
    const legId = legIds[0]!;
    const save = (number: string) =>
      t.prisma.shipmentLeg.update({ where: { id: legId }, data: { trackingNumber: number } });
    if (trackingNumber) await save(trackingNumber);
    return { id, legId, trackingNumber: trackingNumber ?? '', save };
  };
  const load = (id: string) =>
    t.prisma.shipment.findUniqueOrThrow({
      where: { id },
      include: {
        history: { orderBy: { id: 'asc' } },
        trackingEvents: { orderBy: { occurredAt: 'asc' } },
      },
    });
  const codesOf = async (id: string) => (await load(id)).trackingEvents.map(({ code }) => code);

  const scan = (parcelRef: string, code: string, ts = later()) => ({
    parcelRef,
    code,
    ts,
    place: 'Joliet IL',
  });
  const post = (body: string) =>
    t
      .anonymous()
      .post(PATH)
      .set('Content-Type', 'application/json')
      .set('X-Kestrel-Digest', signKestrel(SECRET, body))
      .send(body);
  const postBatch = async (...scans: unknown[]) => {
    const batch = unique('b_20260806_');
    const body = JSON.stringify({ batch, scans });
    await post(body).expect(202);
    return { batch, body };
  };
  const receiptsWith = (text: string) =>
    t.prisma.inboundWebhookReceipt.findMany({
      where: { carrierId: 'kestrel', body: { contains: text } },
      orderBy: { id: 'asc' },
    });

  it('follow a parcel to its delivery, also when scans come late', async () => {
    const url = `${await t.app.getUrl()}${PATH}`;
    const mock = await startKestrel({ holdMs: 60_000, webhooks: { url, retryDelaysMs: [] } });
    try {
      mock.control.setFailures({ outOfOrderRate: 1 });
      const { id, legId, save } = await booked(null);
      const login = {
        baseUrl: mock.url,
        clientId: 'haulboard',
        clientSecret: 'dev-kestrel-secret',
      };
      const { trackingNumber } = await new KestrelAdapter(
        login,
        t.app.get(CarrierCallLog),
      ).createLabel({
        from: { postalCode: '60607', country: 'US' },
        to: { postalCode: '60614', country: 'US' },
        parcels: [{ weightGrams: 1200, lengthMm: 300, widthMm: 200, heightMm: 100 }],
        service: 'SAMEDAY',
        reference: legId,
      });
      await save(trackingNumber);
      mock.control.advance(trackingNumber, 'DLV');
      await mock.control.flush();
      await t.settle();

      expect(mock.control.state().counters).toMatchObject({ events: 6, webhooksFailed: 0 });
      const shipment = await load(id);
      expect(shipment.trackingEvents.map(({ code, status }) => [code, status])).toEqual([
        ['REG', null],
        ['COL', 'picked_up'],
        ['HUB', 'in_transit'],
        ['HUB', 'in_transit'],
        ['OFD', 'out_for_delivery'],
        ['DLV', 'delivered'],
      ]);
      const delivery = shipment.trackingEvents.at(-1)!;
      expect(delivery).toMatchObject({
        legId,
        carrierId: 'kestrel',
        description: 'The parcel was delivered',
        city: expect.any(String),
      });
      expect(shipment).toMatchObject({ status: 'delivered', deliveredAt: delivery.occurredAt });
      expect(shipment.history.at(-1)).toMatchObject({ source: 'carrier:kestrel', reason: null });
    } finally {
      await mock.close();
    }
  });

  it('bring scans of several shipments in one batch', async () => {
    const [first, second] = [await booked(), await booked()];
    await postBatch(
      scan(first.trackingNumber, 'COL'),
      scan(second.trackingNumber, 'NDL'),
      scan(first.trackingNumber, 'HUB', later(2)),
    );
    await t.settle();
    expect(await codesOf(first.id)).toEqual(['COL', 'HUB']);
    expect((await load(first.id)).status).toBe('in_transit');

    const failed = await load(second.id);
    expect(failed.status).toBe('exception');
    expect(failed.history.at(-1)?.reason).toBe('Nobody could receive the parcel');
  });

  it('count once when the same request comes twice', async () => {
    const { id, trackingNumber } = await booked();
    const { batch, body } = await postBatch(scan(trackingNumber, 'COL'));
    await post(body).expect(202);
    await t.settle();
    expect(await receiptsWith(batch)).toMatchObject([
      { status: 'processed' },
      { status: 'processed' },
    ]);
    expect(await codesOf(id)).toEqual(['COL']);
  });

  it('store the good scans of a batch at once, and the others when their parcel is known', async () => {
    const known = await booked();
    const late = await booked(null);
    const number = unique('KC-');
    const { batch } = await postBatch(scan(number, 'COL'), scan(known.trackingNumber, 'COL'));
    await t.settle({ allowFailures: true });
    const [receipt] = await receiptsWith(batch);
    expect(receipt).toMatchObject({
      status: 'failed',
      error: `1 of 2 events failed: No leg has the kestrel tracking number ${number}`,
    });
    expect(t.jobs.failed.at(-1)).toMatchObject({ queue: 'inbound-webhooks', attempt: 10 });
    expect((await load(known.id)).status).toBe('picked_up');

    await late.save(number);
    await t.prisma.inboundWebhookReceipt.update({
      where: { id: receipt!.id },
      data: { status: 'pending', receivedAt: new Date(Date.now() - 31 * 60_000) },
    });
    await t.jobs.tick('inbound-webhooks');
    await t.settle();
    expect(await receiptsWith(batch)).toMatchObject([{ status: 'processed', error: null }]);
    expect(await codesOf(late.id)).toEqual(['COL']);
    expect(await codesOf(known.id)).toEqual(['COL']);
  });

  it('keep a batch with a scan that we cannot read, and do not try it again', async () => {
    const { id, trackingNumber } = await booked();
    const { ts: _left, ...withoutTime } = scan(trackingNumber, 'HUB');
    const { batch } = await postBatch(withoutTime, scan(trackingNumber, 'COL'));
    await t.settle({ allowFailures: true });
    expect(await codesOf(id)).toEqual(['COL']);
    expect(await receiptsWith(batch)).toMatchObject([
      { status: 'failed', error: expect.stringMatching(/^1 of 2 events failed: scan 1: .*ts/s) },
    ]);
    expect(t.jobs.failed.at(-1)).toMatchObject({ queue: 'inbound-webhooks', attempt: 1 });
  });

  it('are tried again when a parcel is unknown, also with a scan that we cannot read', async () => {
    const number = unique('KC-');
    const { ts: _left, ...withoutTime } = scan(number, 'HUB');
    const { batch } = await postBatch(withoutTime, scan(number, 'COL'));
    await t.settle({ allowFailures: true });
    const [receipt] = await receiptsWith(batch);
    expect(receipt?.error).toMatch(/^2 of 2 events failed: No leg has .*; scan 1: /s);
    expect(t.jobs.failed.at(-1)).toMatchObject({ queue: 'inbound-webhooks', attempt: 10 });
  });

  it('name only the first problems of a batch that we cannot read at all', async () => {
    const { batch } = await postBatch(...Array.from({ length: 8 }, () => ({ code: 'COL' })));
    await t.settle({ allowFailures: true });
    const [receipt] = await receiptsWith(batch);
    expect(receipt?.error).toMatch(/^8 of 8 events failed: scan 1: .*scan 5: .*; and 3 more$/s);
    expect(receipt?.error).not.toContain('scan 6');
  });

  it('keep a body that is not a batch, and do not try it again', async () => {
    const body = JSON.stringify({ hello: unique('') });
    await post(body).expect(202);
    await t.settle({ allowFailures: true });
    expect(await receiptsWith(body)).toMatchObject([
      { status: 'failed', error: expect.stringContaining('scans'), processedAt: null },
    ]);
    expect(t.jobs.failed.at(-1)).toMatchObject({ queue: 'inbound-webhooks', attempt: 1 });
  });
});
