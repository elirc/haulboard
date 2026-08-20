import { signPronghorn } from '@haulboard/carrier-pronghorn';
import type { BillingCycle, InvoiceView, ShipmentDetail, WebhookBody } from '@haulboard/contracts';
import { randomInt, randomUUID } from 'node:crypto';
import { ShipmentStatusService } from '../../src/modules/shipments/shipment-status.service';
import type { Caller } from '../../src/platform/auth/auth-context';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { createTestApp, type TestApp, type TestClient } from '../support/app';
import { startReceiver, type Receiver } from '../support/receiver';
import { bookedShipment } from '../support/shipments';

const MINUTE_MS = 60_000;

/** One delivery, and everything that the other modules make of it. */
describe('a delivery, from the carrier to the customer', () => {
  let t: TestApp;
  let receiver: Receiver;
  let customerId: string;
  let customer: TestClient;

  beforeAll(async () => {
    t = await createTestApp({ consumers: ['shipments', 'billing', 'webhooks', 'notifications'] });
    receiver = await startReceiver();
  });
  beforeEach(() => receiver.reset());
  afterAll(async () => {
    await receiver.close();
    await t.close();
  });

  /** An account with a webhook, and a shipment of it that Pronghorn has. */
  const shipmentFor = async (billingCycle: BillingCycle) => {
    ({ id: customerId } = await t.createCustomer());
    await t.prisma.customer.update({ where: { id: customerId }, data: { billingCycle } });
    customer = await t.as('customer', customerId);
    const eventTypes = ['shipment.delivered', 'invoice.issued'];
    await customer.post('/api/webhooks', { url: receiver.url, eventTypes }).expect(201);

    const { id, reference, legIds } = await bookedShipment(t, customerId);
    const trackingNumber = `PX${randomInt(100_000_000, 1_000_000_000)}`;
    await t.prisma.shipmentLeg.update({ where: { id: legIds[0] }, data: { trackingNumber } });
    return { id, reference, trackingNumber };
  };

  const deliveryScan = (trackingNumber: string, occurredAt = new Date()) =>
    JSON.stringify({
      eventId: `pxe_${randomUUID()}`,
      trackingNumber,
      status: 'DELIVERED',
      occurredAt: occurredAt.toISOString(),
      location: { city: 'Denver', region: 'CO' },
    });
  const sendWebhook = (body: string) =>
    t
      .anonymous()
      .post('/webhooks/carriers/pronghorn')
      .set('Content-Type', 'application/json')
      .set('X-Pronghorn-Signature', signPronghorn('dev-pronghorn-webhook-secret', body, new Date()))
      .send(body)
      .expect(202);

  const settle = async () => {
    await t.settle();
    await t.jobs.tick('webhook-delivery');
    await t.jobs.drain();
    expect(t.jobs.failed).toEqual([]);
  };
  /** Gives every consumer each of its events once more, as the relay can do after a crash. */
  const repeatEvents = async () => {
    const jobs = t.jobs.completed.filter(({ queue }) => queue.startsWith('events.'));
    expect(jobs.length).toBeGreaterThan(0);
    for (const { queue, name, data } of jobs) await t.jobs.add(queue, name, data);
  };

  const shipmentNow = async (id: string): Promise<ShipmentDetail> =>
    (await customer.get(`/api/shipments/${id}`).expect(200)).body;
  const invoices = async (): Promise<InvoiceView[]> =>
    (await customer.get('/api/invoices').expect(200)).body.items;
  const charges = (shipmentId: string) => t.prisma.charge.findMany({ where: { shipmentId } });
  const notifications = async (shipmentId: string): Promise<string[]> => {
    const { body } = await customer.get('/api/notifications?limit=100').expect(200);
    const items: { title: string; subject: { id: string } }[] = body.items;
    return items.filter(({ subject }) => subject.id === shipmentId).map(({ title }) => title);
  };
  /** What our customer's server got, in the order of the names. */
  const received = () =>
    receiver.received
      .map(({ body }) => JSON.parse(body) as WebhookBody)
      .sort((a, b) => a.type.localeCompare(b.type) || a.createdAt.localeCompare(b.createdAt));

  it('updates the shipment, charges it, sends the invoice and tells the customer', async () => {
    const { id, reference, trackingNumber } = await shipmentFor('per_delivery');
    await sendWebhook(deliveryScan(trackingNumber));
    await settle();

    const shipment = await shipmentNow(id);
    expect(shipment).toMatchObject({ status: 'delivered', legs: [{ status: 'delivered' }] });
    const [invoice, ...others] = await invoices();
    expect(others).toEqual([]);
    expect(invoice).toMatchObject({ status: 'issued', totalCents: 2500, currency: 'USD' });
    expect(await charges(id)).toMatchObject([
      { type: 'base', amountCents: 2500, invoiceId: invoice!.id },
    ]);
    expect(received()).toMatchObject([
      { type: 'invoice.issued', data: { invoiceId: invoice!.id, totalCents: 2500 } },
      {
        type: 'shipment.delivered',
        data: {
          shipmentId: id,
          reference,
          deliveredAt: shipment.deliveredAt,
          deliveredBefore: false,
        },
      },
    ]);
    expect(await notifications(id)).toContain(`${reference} was delivered`);
  });

  it('does all of it once, when the webhook and our events come twice', async () => {
    const { id, trackingNumber } = await shipmentFor('per_delivery');
    const scan = deliveryScan(trackingNumber);
    await Promise.all([sendWebhook(scan), sendWebhook(scan)]);
    await settle();
    const told = await notifications(id);
    await sendWebhook(scan);
    await repeatEvents();
    await settle();

    expect((await shipmentNow(id)).history.map(({ to }) => to)).toEqual(['booked', 'delivered']);
    expect(await charges(id)).toHaveLength(1);
    expect(await invoices()).toHaveLength(1);
    expect(received().map(({ type }) => type)).toEqual(['invoice.issued', 'shipment.delivered']);
    expect(await notifications(id)).toEqual(told);
  });

  it('leaves the invoice to the monthly run for everybody else', async () => {
    const { id, trackingNumber } = await shipmentFor('monthly');
    await sendWebhook(deliveryScan(trackingNumber));
    await settle();
    expect(await charges(id)).toMatchObject([{ amountCents: 2500, invoiceId: null }]);
    expect(await invoices()).toEqual([]);
    expect(received().map(({ type }) => type)).toEqual(['shipment.delivered']);
  });

  it('tells the customer about a second delivery, and charges the first one only', async () => {
    const { id, reference, trackingNumber } = await shipmentFor('per_delivery');
    await sendWebhook(deliveryScan(trackingNumber, new Date(Date.now() - MINUTE_MS)));
    await settle();
    const dispatcher: Caller = {
      kind: 'user',
      actorId: randomUUID(),
      role: 'dispatcher',
      customerId: null,
    };
    await t.app.get(PrismaService).transaction((tx) =>
      t.app.get(ShipmentStatusService).transition(tx, dispatcher, {
        shipmentId: id,
        to: 'exception',
        reason: 'Left at the wrong address',
      }),
    );
    // Carrier clocks may be a little ahead of ours.
    await sendWebhook(deliveryScan(trackingNumber, new Date(Date.now() + MINUTE_MS)));
    await settle();

    expect((await shipmentNow(id)).status).toBe('delivered');
    const deliveries = received().filter(({ type }) => type === 'shipment.delivered');
    expect(deliveries).toMatchObject([
      { data: { deliveredBefore: false } },
      { data: { deliveredBefore: true } },
    ]);
    expect(deliveries[0]!.id).not.toBe(deliveries[1]!.id);
    expect(await notifications(id)).toContain(`${reference} was delivered again`);
    expect(await charges(id)).toHaveLength(1);
    expect(await invoices()).toHaveLength(1);
  });
});
