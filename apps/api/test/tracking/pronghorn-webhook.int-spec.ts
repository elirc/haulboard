import { signPronghorn, startPronghorn } from '@haulboard/carrier-pronghorn';
import { randomUUID } from 'node:crypto';
import { CarrierCallLog } from '../../src/modules/carriers/carrier-call-log';
import { PronghornAdapter } from '../../src/modules/carriers/pronghorn/pronghorn.adapter';
import { TrackingService } from '../../src/modules/tracking/tracking.service';
import { createTestApp, type TestApp } from '../support/app';
import { bookedShipment } from '../support/shipments';

const PATH = '/webhooks/carriers/pronghorn';
const SECRET = 'dev-pronghorn-webhook-secret';

describe('Pronghorn webhooks', () => {
  let t: TestApp;
  let customerId: string;
  let mock: Awaited<ReturnType<typeof startPronghorn>>;

  beforeAll(async () => {
    t = await createTestApp({ consumers: ['shipments'] });
    // The mock sends real requests, so the application needs a port.
    await t.app.listen(0, '127.0.0.1');
    ({ id: customerId } = await t.createCustomer());
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    const url = `${await t.app.getUrl()}${PATH}`;
    mock = await startPronghorn({ holdMs: 60_000, webhooks: { url, retryDelaysMs: [] } });
  });
  afterEach(() => mock.close());

  /** A booked shipment with a label from the mock. */
  const labelled = async ({ saveNumber = true } = {}) => {
    const shipment = await bookedShipment(t, customerId);
    const legId = shipment.legIds[0]!;
    const pronghorn = new PronghornAdapter(
      { baseUrl: mock.url, apiKey: 'dev-pronghorn-key' },
      t.app.get(CarrierCallLog),
    );
    const { trackingNumber } = await pronghorn.createLabel({
      from: { postalCode: '60607', country: 'US' },
      to: { postalCode: '80202', country: 'US' },
      parcels: [{ weightGrams: 1200, lengthMm: 300, widthMm: 200, heightMm: 100 }],
      service: 'GROUND',
      reference: legId,
    });
    const save = () =>
      t.prisma.shipmentLeg.update({ where: { id: legId }, data: { trackingNumber } });
    if (saveNumber) await save();
    return { ...shipment, legId, trackingNumber, save };
  };
  const load = (id: string) =>
    t.prisma.shipment.findUniqueOrThrow({
      where: { id },
      include: {
        legs: true,
        history: { orderBy: { id: 'asc' } },
        trackingEvents: { orderBy: { occurredAt: 'asc' } },
      },
    });
  const receiptsWith = (text: string) =>
    t.prisma.inboundWebhookReceipt.findMany({
      where: { body: { contains: text } },
      orderBy: { id: 'asc' },
    });

  const event = (overrides: object = {}) => ({
    eventId: `pxe_${randomUUID()}`,
    trackingNumber: 'PX000000000',
    status: 'IN_TRANSIT',
    occurredAt: new Date().toISOString(),
    location: { city: 'Denver', region: 'CO' },
    ...overrides,
  });
  const post = (
    body: string,
    signature: string | null = signPronghorn(SECRET, body, new Date()),
  ) => {
    const request = t.anonymous().post(PATH).set('Content-Type', 'application/json');
    if (signature !== null) request.set('X-Pronghorn-Signature', signature);
    return request.send(body);
  };

  it('makes one entry of each event and ends with the right status, whatever the order', async () => {
    mock.control.setFailures({ duplicateEventRate: 1, outOfOrderRate: 1 });
    const { id, legId, trackingNumber } = await labelled();
    mock.control.advance(trackingNumber, 'DELIVERED');
    await mock.control.flush();
    await t.settle();

    const { counters } = mock.control.state();
    expect(counters).toMatchObject({ events: 6, webhooksDelivered: 12, webhooksFailed: 0 });
    expect(counters.eventsHeldBack).toBeGreaterThan(1);
    const receipts = await receiptsWith(trackingNumber);
    expect(receipts).toHaveLength(12);
    expect(receipts.every(({ status, processedAt }) => status === 'processed' && processedAt)).toBe(
      true,
    );

    const shipment = await load(id);
    expect(shipment.trackingEvents.map(({ code }) => code)).toEqual([
      'LABEL_CREATED',
      'COLLECTED',
      'IN_TRANSIT',
      'IN_TRANSIT',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
    ]);
    const delivery = shipment.trackingEvents.at(-1)!;
    expect(delivery).toMatchObject({
      legId,
      carrierId: 'pronghorn',
      status: 'delivered',
      description: 'The parcel was delivered',
      city: expect.any(String),
    });
    expect(shipment).toMatchObject({ status: 'delivered', deliveredAt: delivery.occurredAt });
    expect(shipment.legs).toMatchObject([
      { status: 'delivered', statusOccurredAt: delivery.occurredAt },
    ]);
    // The late events are in the timeline and change nothing.
    expect(shipment.history.map(({ toStatus }) => toStatus)).toEqual([
      'booked',
      'picked_up',
      'in_transit',
      'delivered',
    ]);
    expect(shipment.history.at(-1)).toMatchObject({ source: 'carrier:pronghorn', reason: null });

    const published = await t.prisma.outboxEvent.groupBy({
      by: ['type'],
      where: { aggregateId: id, type: { in: ['tracking.event_recorded', 'shipment.delivered'] } },
      _count: true,
    });
    expect(Object.fromEntries(published.map(({ type, _count }) => [type, _count]))).toEqual({
      'tracking.event_recorded': 6,
      'shipment.delivered': 1,
    });
  });

  it('raises an exception with a sentence, and clears it when the parcel arrives', async () => {
    const { id, trackingNumber } = await labelled();
    mock.control.advance(trackingNumber, 'ATTEMPT_FAILED');
    await mock.control.flush();
    await t.settle();
    const failed = await load(id);
    expect(failed.status).toBe('exception');
    expect(failed.history.at(-1)?.reason).toBe('Nobody could receive the parcel');

    mock.control.advance(trackingNumber, 'DELIVERED');
    await mock.control.flush();
    await t.settle();
    expect((await load(id)).status).toBe('delivered');
  });

  it('keeps an event whose status we do not know, and changes nothing', async () => {
    const { id, trackingNumber } = await labelled();
    await post(JSON.stringify(event({ trackingNumber, status: 'AT_LOCKER' }))).expect(202);
    await mock.control.flush();
    await t.settle();
    const shipment = await load(id);
    expect(shipment.status).toBe('booked');
    expect(shipment.trackingEvents).toContainEqual(
      expect.objectContaining({ code: 'AT_LOCKER', status: null, description: null }),
    );
  });

  describe('the signature', () => {
    const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);
    const cases: [string, (body: string) => string | null][] = [
      ['is missing', () => null],
      ['has another secret', (body) => signPronghorn('guess', body, new Date())],
      ['belongs to another body', () => signPronghorn(SECRET, '{}', new Date())],
      ['is too old', (body) => signPronghorn(SECRET, body, minutesAgo(6))],
      ['is from the future', (body) => signPronghorn(SECRET, body, minutesAgo(-6))],
    ];

    it.each(cases)('refuses the webhook when it %s, and keeps nothing', async (_case, sign) => {
      const { eventId, ...rest } = event();
      const body = JSON.stringify({ eventId, ...rest });
      const { body: answer } = await post(body, sign(body)).expect(401);
      expect(answer.error.code).toBe('unauthorized');
      expect(await receiptsWith(eventId)).toEqual([]);
    });

    it('comes before parsing, so a stranger learns nothing about the body', async () => {
      await post('{ not json', null).expect(401);
      await post('', null).expect(401);
    });
  });

  it('keeps a body that it cannot read, and does not try it again', async () => {
    const { occurredAt: _left, ...broken } = event();
    await post(JSON.stringify(broken)).expect(202);
    await t.settle({ allowFailures: true });

    expect(await receiptsWith(broken.eventId)).toMatchObject([
      { status: 'failed', error: expect.stringContaining('occurredAt'), processedAt: null },
    ]);
    expect(t.jobs.failed.at(-1)).toMatchObject({ queue: 'inbound-webhooks', attempt: 1 });
  });

  it('waits for the tracking number, and can start again after it gave up', async () => {
    const { id, trackingNumber, save } = await labelled({ saveNumber: false });
    await mock.control.flush();
    await t.settle({ allowFailures: true });
    const [receipt] = await receiptsWith(trackingNumber);
    expect(receipt).toMatchObject({
      status: 'failed',
      error: `No leg has the pronghorn tracking number ${trackingNumber}`,
    });
    expect(t.jobs.failed.at(-1)).toMatchObject({ attempt: 10 });

    await save();
    await t.prisma.inboundWebhookReceipt.update({
      where: { id: receipt!.id },
      data: { status: 'pending', receivedAt: new Date(Date.now() - 31 * 60_000) },
    });
    await t.jobs.tick('inbound-webhooks');
    await t.settle();
    expect(await receiptsWith(trackingNumber)).toMatchObject([
      { status: 'processed', error: null },
    ]);
    expect((await load(id)).trackingEvents).toMatchObject([{ code: 'LABEL_CREATED' }]);
  });

  it('leaves a fresh receipt to its own job when it looks for forgotten ones', async () => {
    const body = JSON.stringify(event());
    const receipt = await t.prisma.inboundWebhookReceipt.create({
      data: { carrierId: 'pronghorn', headers: {}, body },
    });
    await t.jobs.tick('inbound-webhooks');
    await t.jobs.drain();
    const after = await t.prisma.inboundWebhookReceipt.findUnique({ where: { id: receipt.id } });
    expect(after).toMatchObject({ status: 'pending', error: null });
    await t.prisma.inboundWebhookReceipt.delete({ where: { id: receipt.id } });
  });

  it('counts an event once when two jobs bring it at the same moment', async () => {
    const { id, trackingNumber } = await labelled();
    await mock.control.flush();
    const tracking = t.app.get(TrackingService);
    const scan = {
      key: `pxe_${randomUUID()}`,
      trackingNumber,
      code: 'COLLECTED',
      status: 'picked_up' as const,
      description: 'Pronghorn collected the parcel',
      city: 'Joliet',
      region: 'IL',
      occurredAt: new Date(),
    };
    const results = await Promise.all(
      Array.from({ length: 5 }, () => tracking.record('pronghorn', scan)),
    );
    expect(results.sort()).toEqual([...Array(4).fill('duplicate'), 'recorded']);
    await t.settle();
    expect(
      (await load(id)).trackingEvents.filter(({ eventKey }) => eventKey === scan.key),
    ).toHaveLength(1);
  });
});
