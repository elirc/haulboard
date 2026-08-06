import type {
  DomainEventPayloads,
  WebhookBody,
  WebhookDelivery,
  WebhookEventType,
  WebhookWithSecret,
} from '@haulboard/contracts';
import { createHmac, randomUUID } from 'node:crypto';
import { APP_CONFIG, type AppConfig } from '../../src/config/config';
import { WebhookTargets } from '../../src/modules/webhooks/webhook-targets';
import { OutboxService } from '../../src/platform/outbox/outbox.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { createTestApp, type TestApp, type TestClient } from '../support/app';
import { startReceiver, type ReceivedRequest, type Receiver } from '../support/receiver';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

type PublicEvent = {
  [T in WebhookEventType]: { type: T; payload: DomainEventPayloads[T] };
}[WebhookEventType];

const booked: PublicEvent = {
  type: 'shipment.booked',
  payload: { reference: 'SHP-1', legIds: ['leg-1'], serviceLevel: 'standard' },
};
const cancelled: PublicEvent = {
  type: 'shipment.cancelled',
  payload: { reference: 'SHP-1', reason: null, cancelledBy: 'customer' },
};

/** What a receiver does with the header. Written from the docs and not with our own code. */
function isSignedWith(secret: string, { headers, body }: ReceivedRequest): boolean {
  const parts = String(headers['x-haulboard-signature']).split(',');
  const time = parts[0]?.slice('t='.length);
  const expected = createHmac('sha256', secret).update(`${time}.${body}`).digest('hex');
  const isRecent = Math.abs(Date.now() / 1000 - Number(time)) < 60;
  return isRecent && parts.includes(`v1=${expected}`);
}

describe('webhook deliveries', () => {
  let t: TestApp;
  let receiver: Receiver;
  let customerId: string;
  let customer: TestClient;
  beforeAll(async () => {
    t = await createTestApp({ consumers: ['webhooks'] });
    receiver = await startReceiver();
  });
  beforeEach(async () => {
    receiver.reset();
    ({ id: customerId } = await t.createCustomer());
    customer = await t.as('customer', customerId);
  });
  afterAll(async () => {
    await receiver.close();
    await t.close();
  });

  const subscribe = async (changes: object = {}): Promise<WebhookWithSecret> => {
    const input = { url: receiver.url, eventTypes: ['shipment.booked'], ...changes };
    return (await customer.post('/api/webhooks', input).expect(201)).body;
  };
  const publish = async (event: PublicEvent = booked, forCustomer = customerId) => {
    const aggregate = { type: 'shipment', id: randomUUID() };
    await t.app
      .get(PrismaService)
      .transaction((tx) =>
        t.app.get(OutboxService).publish(tx, { ...event, aggregate, customerId: forCustomer }),
      );
    await t.settle();
    return aggregate.id;
  };
  const runJob = async () => {
    await t.jobs.tick('webhook-delivery');
    await t.jobs.drain();
    expect(t.jobs.failed).toEqual([]);
  };
  const makeDue = () =>
    t.prisma.webhookDelivery.updateMany({
      where: { customerId },
      data: { nextTryAt: new Date(0) },
    });
  const deliveriesOf = async (id: string): Promise<WebhookDelivery[]> =>
    (await customer.get(`/api/webhooks/${id}/deliveries`).expect(200)).body.items;
  const onlyDeliveryOf = async (id: string): Promise<WebhookDelivery> => {
    const [delivery, ...others] = await deliveriesOf(id);
    expect(others).toEqual([]);
    return delivery!;
  };
  const answerWith = (status: number, headers: Record<string, string> = {}) => {
    receiver.answer = (res) => res.writeHead(status, headers).end();
  };

  it('sends an event to every webhook that wants it, signed with its own secret', async () => {
    const [first, second] = [await subscribe(), await subscribe()];
    const uninterested = await subscribe({ eventTypes: ['invoice.issued'] });
    const shipmentId = await publish();
    await publish(cancelled);
    await publish(booked, (await t.createCustomer()).id);
    await runJob();

    expect(receiver.received).toHaveLength(2);
    const bodies = receiver.received.map(({ body }) => JSON.parse(body) as WebhookBody);
    expect(bodies[0]).toEqual({
      id: expect.stringMatching(/^[\da-f-]{36}$/),
      type: 'shipment.booked',
      createdAt: expect.any(String),
      data: { shipmentId, reference: 'SHP-1', serviceLevel: 'standard' },
    });
    expect(bodies[1]).toEqual(bodies[0]);

    for (const { id, secret } of [first, second]) {
      const delivery = await onlyDeliveryOf(id);
      expect(delivery).toMatchObject({
        eventId: bodies[0]?.id,
        status: 'delivered',
        attempts: 1,
        nextTryAt: null,
        responseStatus: 200,
        responseBody: 'ok',
        lastError: null,
      });
      const request = receiver.received.find(
        ({ headers }) => headers['x-haulboard-delivery'] === delivery.id,
      );
      expect(request?.headers['content-type']).toBe('application/json');
      expect(isSignedWith(secret, request!)).toBe(true);
    }
    expect(await deliveriesOf(uninterested.id)).toEqual([]);
  });

  it('sends everything that is due once, also when two workers look at the same moment', async () => {
    const { id } = await subscribe();
    // More than one webhook gets in one batch.
    for (let i = 0; i < 12; i++) await publish();
    await t.jobs.tick('webhook-delivery');
    await Promise.all([t.jobs.drain(), t.jobs.tick('webhook-delivery').then(() => t.jobs.drain())]);
    expect(receiver.received).toHaveLength(12);
    expect((await deliveriesOf(id)).every(({ status }) => status === 'delivered')).toBe(true);
  });

  it('leaves room for others when one customer is far behind', async () => {
    // Together these are due before the other one, and more than one batch can hold.
    for (let i = 0; i < 11; i++) await subscribe();
    for (let i = 0; i < 5; i++) await publish();

    const { id: otherId } = await t.createCustomer();
    const other = await t.as('customer', otherId);
    await other
      .post('/api/webhooks', { url: `${receiver.url}/other`, eventTypes: ['shipment.booked'] })
      .expect(201);
    await publish(booked, otherId);

    await runJob();
    expect(receiver.received).toHaveLength(56);
    // In the first batch: at most 20 of the first customer, and then this one.
    const place = receiver.received.findIndex(({ path }) => path.endsWith('/other'));
    expect(place).toBeGreaterThanOrEqual(0);
    expect(place).toBeLessThanOrEqual(20);
  });

  it('tries again after a minute, as the same delivery with a new signature', async () => {
    const { id, secret } = await subscribe();
    answerWith(500);
    await publish();
    await runJob();

    const waiting = await onlyDeliveryOf(id);
    expect(waiting).toMatchObject({ status: 'queued', attempts: 1, responseStatus: 500 });
    expect(waiting.lastError).toBe('The receiver answered with 500');
    const waitMs = Date.parse(waiting.nextTryAt!) - Date.now();
    expect(waitMs).toBeGreaterThan(0.5 * MINUTE_MS);
    expect(waitMs).toBeLessThan(1.3 * MINUTE_MS);
    await runJob();
    expect(receiver.received).toHaveLength(1);

    receiver.reset();
    await makeDue();
    await runJob();
    expect(await onlyDeliveryOf(id)).toMatchObject({
      id: waiting.id,
      status: 'delivered',
      attempts: 2,
      lastError: null,
    });
    expect(receiver.received[0]?.headers['x-haulboard-delivery']).toBe(waiting.id);
    expect(isSignedWith(secret, receiver.received[0]!)).toBe(true);
  });

  it('gives a receiver the time that it asks for', async () => {
    const { id } = await subscribe();
    answerWith(429, { 'Retry-After': '1800' });
    await publish();
    await runJob();
    const { nextTryAt } = await onlyDeliveryOf(id);
    expect(Date.parse(nextTryAt!) - Date.now()).toBeGreaterThan(29 * MINUTE_MS);
  });

  it('marks a delivery as failed after six tries', async () => {
    const { id } = await subscribe();
    answerWith(503);
    await publish();
    for (let i = 0; i < 8; i++) {
      await makeDue();
      await runJob();
    }
    expect(receiver.received).toHaveLength(6);
    expect(await onlyDeliveryOf(id)).toMatchObject({
      status: 'failed',
      attempts: 6,
      nextTryAt: null,
      responseStatus: 503,
    });
  });

  it('does not follow a redirect', async () => {
    const { id } = await subscribe();
    answerWith(308, { Location: `${receiver.url}/other` });
    await publish();
    await runJob();
    expect(receiver.received).toHaveLength(1);
    const { status, lastError } = await onlyDeliveryOf(id);
    expect(status).toBe('queued');
    expect(lastError).toContain('redirect');
  });

  it('stores the start of whatever a receiver answers', async () => {
    const { id } = await subscribe();
    receiver.answer = (res) => res.end(`a\0b${'x'.repeat(5000)}`);
    await publish();
    await runJob();
    const { status, responseBody } = await onlyDeliveryOf(id);
    expect(status).toBe('delivered');
    expect(responseBody).toBe(`ab${'x'.repeat(1021)}`);
  });

  it('checks the address again when it connects', async () => {
    const config = t.app.get<AppConfig>(APP_CONFIG);
    const resolve = jest.spyOn(t.app.get(WebhookTargets), 'resolve');
    try {
      config.WEBHOOK_TARGETS = 'public';
      resolve.mockResolvedValue([{ address: '1.1.1.1', family: 4 }]);
      const { port } = new URL(receiver.url);
      const { id } = await subscribe({ url: `https://hooks.customer.example:${port}/` });

      resolve.mockResolvedValue([{ address: '127.0.0.1', family: 4 }]);
      let connections = 0;
      receiver.onConnection(() => (connections += 1));
      await publish();
      await runJob();
      expect(connections).toBe(0);
      expect(await onlyDeliveryOf(id)).toMatchObject({
        status: 'queued',
        attempts: 1,
        responseStatus: null,
        lastError: 'We cannot find a public address for this host',
      });
    } finally {
      config.WEBHOOK_TARGETS = 'any';
      resolve.mockRestore();
    }
  });

  it('holds what is waiting while the webhook is paused, and takes nothing new', async () => {
    const { id } = await subscribe();
    const setStatus = (status: string) =>
      customer.patch(`/api/webhooks/${id}`, { status }).expect(200);
    const before = await publish();
    await setStatus('paused');
    await publish();
    await runJob();
    expect(receiver.received).toEqual([]);

    await setStatus('active');
    await runJob();
    expect(receiver.received.map(({ body }) => JSON.parse(body).data.shipmentId)).toEqual([before]);
  });

  it('signs with both secrets after a change, until the old one runs out', async () => {
    const { id, secret: old } = await subscribe();
    const { body } = await customer.post(`/api/webhooks/${id}/rotate-secret`).expect(200);
    await publish();
    await runJob();
    expect(isSignedWith(body.secret, receiver.received[0]!)).toBe(true);
    expect(isSignedWith(old, receiver.received[0]!)).toBe(true);

    await t.prisma.webhookSubscription.update({
      where: { id },
      data: { previousSecretUntil: new Date(Date.now() - 1000) },
    });
    await publish();
    await runJob();
    expect(isSignedWith(body.secret, receiver.received[1]!)).toBe(true);
    expect(isSignedWith(old, receiver.received[1]!)).toBe(false);
  });

  describe('the test button', () => {
    it('works while the webhook is paused, and is tried once', async () => {
      const { id, secret } = await subscribe();
      await customer.patch(`/api/webhooks/${id}`, { status: 'paused' }).expect(200);
      const { body: queued } = await customer.post(`/api/webhooks/${id}/test`).expect(202);
      expect(queued).toMatchObject({ eventType: 'webhook.test', status: 'queued', attempts: 0 });
      await runJob();
      expect(JSON.parse(receiver.received[0]!.body)).toMatchObject({
        id: queued.eventId,
        type: 'webhook.test',
      });
      expect(isSignedWith(secret, receiver.received[0]!)).toBe(true);
      expect(await onlyDeliveryOf(id)).toMatchObject({ id: queued.id, status: 'delivered' });

      answerWith(404);
      await customer.post(`/api/webhooks/${id}/test`).expect(202);
      await runJob();
      const [latest] = await deliveriesOf(id);
      expect(latest).toMatchObject({ status: 'failed', attempts: 1, responseStatus: 404 });
      // It says nothing about the real events.
      const { body } = await customer.get(`/api/webhooks/${id}`).expect(200);
      expect(body.failingSince).toBeNull();
    });

    it('has a limit', async () => {
      const { id } = await subscribe();
      for (let i = 0; i < 10; i++) await customer.post(`/api/webhooks/${id}/test`).expect(202);
      const blocked = await customer.post(`/api/webhooks/${id}/test`).expect(429);
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    });
  });

  describe('a webhook that keeps failing', () => {
    const failFor = (id: string, days: number, failedTries: number) =>
      t.prisma.webhookSubscription.update({
        where: { id },
        data: { failedTries, failingSince: new Date(Date.now() - days * DAY_MS) },
      });
    const read = async (id: string) => (await customer.get(`/api/webhooks/${id}`)).body;
    const emails = () =>
      t.prisma.outboundMessage.findMany({ where: { customerId, template: 'webhook.disabled' } });

    it('is turned off after 20 tries in three days, and the customer hears about it once', async () => {
      const { id } = await subscribe();
      await failFor(id, 3.1, 19);
      answerWith(500);
      for (let i = 0; i < 3; i++) await publish();
      await runJob();

      expect((await read(id)).status).toBe('disabled');
      expect(await emails()).toMatchObject([{ recipient: customer.email, status: 'queued' }]);
      const audit = await t.prisma.auditLog.findMany({
        where: { entityId: id, action: 'webhook.disabled' },
      });
      expect(audit).toMatchObject([{ actorType: 'system', customerId }]);

      // Turning it on again gives it a fresh start, and continues with what was waiting.
      receiver.reset();
      await customer.patch(`/api/webhooks/${id}`, { status: 'active' }).expect(200);
      expect(await read(id)).toMatchObject({ status: 'active', failingSince: null });
      await makeDue();
      await runJob();
      expect(receiver.received).toHaveLength(3);
    });

    it.each([
      ['only for a day', 1, 50],
      ['only a few times', 10, 5],
    ])('stays on when it failed %s', async (_, days, failedTries) => {
      const { id } = await subscribe();
      await failFor(id, days, failedTries);
      answerWith(500);
      await publish();
      await runJob();
      expect((await read(id)).status).toBe('active');
      expect(await emails()).toEqual([]);
    });

    it('starts to count again after one try that works', async () => {
      const { id } = await subscribe();
      answerWith(500);
      await publish();
      await runJob();
      expect((await read(id)).failingSince).not.toBeNull();

      receiver.reset();
      await publish();
      await runJob();
      expect(await t.prisma.webhookSubscription.findUnique({ where: { id } })).toMatchObject({
        failedTries: 0,
        failingSince: null,
      });
    });
  });

  it('deletes deliveries after 30 days, and all of them with the webhook', async () => {
    const { id } = await subscribe();
    await publish();
    await publish();
    const [recent, old] = await deliveriesOf(id);
    await t.prisma.webhookDelivery.update({
      where: { id: old!.id },
      data: { createdAt: new Date(Date.now() - 30.1 * DAY_MS) },
    });
    await t.jobs.tick('housekeeping');
    await t.jobs.drain();
    expect((await deliveriesOf(id)).map((delivery) => delivery.id)).toEqual([recent!.id]);

    await customer.delete(`/api/webhooks/${id}`).expect(204);
    expect(await t.prisma.webhookDelivery.count({ where: { customerId } })).toBe(0);
    await runJob();
    expect(receiver.received).toEqual([]);
  });
});
