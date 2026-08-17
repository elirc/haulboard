import type { WebhookDeadLetter, WebhookWithSecret } from '@haulboard/contracts';
import { randomUUID } from 'node:crypto';
import { OutboxService } from '../../src/platform/outbox/outbox.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { createTestApp, type TestApp, type TestClient } from '../support/app';
import { untilSomeoneWaitsFor } from '../support/locks';
import { startReceiver, type Receiver } from '../support/receiver';

const DAY_MS = 24 * 60 * 60 * 1000;
const LETTERS = '/api/admin/webhook-dead-letters';

describe('webhook dead letters', () => {
  let t: TestApp;
  let receiver: Receiver;
  let admin: TestClient;
  let customerId: string;
  let customer: TestClient;
  beforeAll(async () => {
    t = await createTestApp({ consumers: ['webhooks'] });
    receiver = await startReceiver();
    admin = await t.as('admin');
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

  const subscribe = async (): Promise<WebhookWithSecret> => {
    const input = { url: receiver.url, eventTypes: ['shipment.booked'] };
    return (await customer.post('/api/webhooks', input).expect(201)).body;
  };
  const runJob = async () => {
    await t.jobs.tick('webhook-delivery');
    await t.jobs.drain();
    expect(t.jobs.failed).toEqual([]);
  };
  const answerWith = (status: number) => {
    receiver.answer = (res) => res.writeHead(status).end('no');
  };
  /** Skips to the last try of everything that is waiting. */
  const dueForLastTry = () =>
    t.prisma.webhookDelivery.updateMany({
      where: { customerId, status: 'queued' },
      data: { attempts: 5, nextTryAt: new Date(0) },
    });
  const failLastTry = async () => {
    answerWith(500);
    await dueForLastTry();
    await runJob();
  };
  const publish = async () => {
    await t.app.get(PrismaService).transaction((tx) =>
      t.app.get(OutboxService).publish(tx, {
        type: 'shipment.booked',
        aggregate: { type: 'shipment', id: randomUUID() },
        customerId,
        payload: { reference: 'SHP-1', legIds: [], serviceLevel: 'standard' },
      }),
    );
    await t.settle();
  };
  /** One event for the webhook that failed for good. */
  const deadLetter = async (): Promise<WebhookDeadLetter> => {
    await publish();
    await failLastTry();
    const [latest] = await list();
    return latest!;
  };
  const list = async (query = `customerId=${customerId}`): Promise<WebhookDeadLetter[]> =>
    (await admin.get(`${LETTERS}?${query}`).expect(200)).body.items;
  const deliveriesOf = async (id: string) =>
    (await customer.get(`/api/webhooks/${id}/deliveries`).expect(200)).body.items;

  it('keeps a delivery that used up its tries, and the customer still sees that it failed', async () => {
    const webhook = await subscribe();
    const letter = await deadLetter();
    expect(letter).toMatchObject({
      webhookId: webhook.id,
      customerId,
      eventType: 'shipment.booked',
      attempts: 6,
      responseStatus: 500,
      responseBody: 'no',
      lastError: 'The receiver answered with 500',
      body: receiver.received[0]?.body,
    });
    expect(await deliveriesOf(webhook.id)).toMatchObject([{ id: letter.id, status: 'failed' }]);
  });

  it('does not keep a test that failed', async () => {
    const { id } = await subscribe();
    answerWith(500);
    await customer.post(`/api/webhooks/${id}/test`).expect(202);
    await runJob();
    expect(await deliveriesOf(id)).toMatchObject([{ status: 'failed' }]);
    expect(await list()).toEqual([]);
  });

  it('sends it again as the same delivery, with all of its tries', async () => {
    const webhook = await subscribe();
    const letter = await deadLetter();
    const { body: queued } = await admin.post(`${LETTERS}/${letter.id}/redeliver`).expect(202);
    expect(queued).toMatchObject({
      id: letter.id,
      eventId: letter.eventId,
      status: 'queued',
      attempts: 0,
      lastError: null,
    });
    expect(await list()).toEqual([]);

    receiver.reset();
    await runJob();
    expect(receiver.received).toHaveLength(1);
    expect(receiver.received[0]).toMatchObject({ body: letter.body });
    expect(receiver.received[0]?.headers['x-haulboard-delivery']).toBe(letter.id);
    expect(await deliveriesOf(webhook.id)).toMatchObject([{ status: 'delivered', attempts: 1 }]);

    const audit = await t.prisma.auditLog.findMany({ where: { action: 'webhook.redelivered' } });
    expect(audit.filter((entry) => entry.entityId === webhook.id)).toMatchObject([
      { actorId: admin.userId, customerId, details: { deliveryId: letter.id } },
    ]);
  });

  it('comes back when it fails again', async () => {
    await subscribe();
    const letter = await deadLetter();
    await admin.post(`${LETTERS}/${letter.id}/redeliver`).expect(202);
    await failLastTry();
    expect(await list()).toMatchObject([{ id: letter.id, attempts: 6 }]);
  });

  it('can still be sent when the delivery itself was deleted long ago', async () => {
    const webhook = await subscribe();
    const letter = await deadLetter();
    const old = { createdAt: new Date(Date.now() - 60 * DAY_MS) };
    await t.prisma.webhookDelivery.update({ where: { id: letter.id }, data: old });
    await t.prisma.webhookDeadLetter.update({ where: { id: letter.id }, data: old });
    const cleanUp = async () => {
      await t.jobs.tick('housekeeping');
      await t.jobs.drain();
    };
    await cleanUp();
    expect(await deliveriesOf(webhook.id)).toEqual([]);

    await admin.post(`${LETTERS}/${letter.id}/redeliver`).expect(202);
    // It counts as new, or this would delete it before it is sent.
    await cleanUp();
    receiver.reset();
    await runJob();
    expect(await deliveriesOf(webhook.id)).toMatchObject([{ id: letter.id, status: 'delivered' }]);
  });

  it('is sent once when two people press the button together', async () => {
    await subscribe();
    const { id } = await deadLetter();
    const press = () => admin.post(`${LETTERS}/${id}/redeliver`);
    const answers = await Promise.all([press(), press()]);
    expect(answers.map(({ status }) => status).sort()).toEqual([202, 404]);
  });

  it('does not get in the way of a webhook that is being deleted', async () => {
    const { id } = await subscribe();
    const letter = await deadLetter();
    // The row of the delivery goes first, after 30 days. Sending again has to create it, and
    // that needs the webhook too.
    await t.prisma.webhookDelivery.delete({ where: { id: letter.id } });

    const redelivery = await t.app.get(PrismaService).transaction(async (tx) => {
      const [me] = await tx.$queryRaw<{ pid: number }[]>`
        SELECT pg_backend_pid() AS pid FROM webhook_subscriptions
        WHERE id = ${id}::uuid
        FOR UPDATE`;
      const answer = admin.post(`${LETTERS}/${letter.id}/redeliver`).then((response) => response);
      await untilSomeoneWaitsFor(t.prisma, me!.pid);
      await tx.webhookSubscription.delete({ where: { id } });
      return { answer };
    });
    expect((await redelivery.answer).status).toBe(404);
  });

  it('ignores a result that comes after the one of somebody else', async () => {
    await subscribe();
    await publish();
    // While the receiver thinks about our last try, another worker has given up on it.
    receiver.answer = (res) => {
      const theirs = { status: 'failed', attempts: 6, lastError: 'The other worker' } as const;
      void t.prisma.webhookDelivery
        .updateMany({ where: { customerId }, data: theirs })
        .then(() => res.end('ok'));
    };
    await dueForLastTry();
    await runJob();
    expect(await t.prisma.webhookDelivery.findFirst({ where: { customerId } })).toMatchObject({
      status: 'failed',
      attempts: 6,
      lastError: 'The other worker',
    });
  });

  it('waits until the webhook is on', async () => {
    const webhook = await subscribe();
    const { id } = await deadLetter();
    await customer.patch(`/api/webhooks/${webhook.id}`, { status: 'paused' }).expect(200);
    const { body } = await admin.post(`${LETTERS}/${id}/redeliver`).expect(409);
    expect(body.error.code).toBe('webhook_not_active');
    expect(await list()).toHaveLength(1);
  });

  it('is for admins, who can filter and page', async () => {
    const [first, second] = [await subscribe(), await subscribe()];
    await deadLetter();
    const all = await list();
    expect(all.map((letter) => letter.webhookId).sort()).toEqual([first.id, second.id].sort());
    expect(await list(`webhookId=${first.id}`)).toMatchObject([{ webhookId: first.id }]);

    const page = await admin.get(`${LETTERS}?customerId=${customerId}&limit=1`).expect(200);
    const next = await list(`customerId=${customerId}&limit=1&cursor=${page.body.nextCursor}`);
    expect([...page.body.items, ...next]).toEqual(all);

    for (const client of [customer, await t.as('dispatcher')]) {
      await client.get(LETTERS).expect(403);
      await client.post(`${LETTERS}/${all[0]!.id}/redeliver`).expect(403);
    }
    await admin.post(`${LETTERS}/${randomUUID()}/redeliver`).expect(404);
  });

  it('is deleted after 90 days, or together with the webhook', async () => {
    const webhook = await subscribe();
    const [old, recent] = [await deadLetter(), await deadLetter()];
    const age = (id: string, days: number) =>
      t.prisma.webhookDeadLetter.update({
        where: { id },
        data: { createdAt: new Date(Date.now() - days * DAY_MS) },
      });
    await age(old.id, 90.1);
    await age(recent.id, 89.9);
    await t.jobs.tick('housekeeping');
    await t.jobs.drain();
    expect((await list()).map((letter) => letter.id)).toEqual([recent.id]);

    await customer.delete(`/api/webhooks/${webhook.id}`).expect(204);
    expect(await list()).toEqual([]);
  });
});
