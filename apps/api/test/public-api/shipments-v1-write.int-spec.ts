import type { ApiScope, CreatedApiKey, ShipmentDetailV1 } from '@haulboard/contracts';
import { randomUUID } from 'node:crypto';
import { IdempotencyService } from '../../src/modules/public-api/idempotency.service';
import type { Tx } from '../../src/platform/prisma/prisma.service';
import { createTestApp, type TestApp, type TestClient } from '../support/app';
import { untilSomeoneWaitsFor } from '../support/locks';
import { bookedShipment, shipmentBody } from '../support/shipments';

const URL = '/public/v1/shipments';

describe('public API v1, creating and cancelling shipments', () => {
  let t: TestApp;
  let customerId: string;
  let key: string;

  beforeAll(async () => {
    t = await createTestApp();
    customerId = (await t.createCustomer()).id;
    key = await newKey(await t.as('customer', customerId));
  });
  afterAll(() => t.close());

  const newKey = async (by: TestClient, scopes: ApiScope[] = ['read', 'write']) => {
    const res = await by.post('/api/api-keys', { name: 'Test', scopes }).expect(201);
    return (res.body as CreatedApiKey).key;
  };
  const post = (url: string, body?: object, withKey = key) =>
    t.anonymous().post(url).set('Authorization', `Bearer ${withKey}`).send(body);
  const create = (idempotencyKey: string, body: object = shipmentBody(), withKey = key) =>
    post(URL, body, withKey).set('Idempotency-Key', idempotencyKey);
  const get = (id: string, withKey = key) =>
    t.anonymous().get(`${URL}/${id}`).set('Authorization', `Bearer ${withKey}`);
  const withRef = (customerRef: string) => ({ ...shipmentBody(), customerRef });
  const countOf = (customerRef: string) => t.prisma.shipment.count({ where: { customerRef } });

  describe('create', () => {
    it('makes a shipment of the account, and answers like the read does', async () => {
      const res = await create(randomUUID(), withRef('PO-API')).expect(201);
      const created: ShipmentDetailV1 = res.body;
      expect(created).toMatchObject({
        customerRef: 'PO-API',
        status: 'created',
        serviceLevel: 'standard',
        price: null,
        legs: [],
      });
      expect((await get(created.id).expect(200)).body).toEqual(created);

      const row = await t.prisma.shipment.findUniqueOrThrow({ where: { id: created.id } });
      expect(row).toMatchObject({ customerId, createdById: null });
    });

    it('takes back what it gives out, with null for what is not there', async () => {
      const { body } = await create(randomUUID()).expect(201);
      const { origin, destination } = body as ShipmentDetailV1;
      expect(origin).toMatchObject({ line2: null, phone: null });
      const again = await create(randomUUID(), { ...shipmentBody(), origin, destination });
      expect(again.status).toBe(201);
      expect(again.body).toMatchObject({ origin, destination });
    });

    it('gives a repeat the first answer, even when the shipment has changed since', async () => {
      const [idempotencyKey, body] = [randomUUID(), withRef(`PO-${randomUUID()}`)];
      const first = await create(idempotencyKey, body).expect(201);
      await post(`${URL}/${first.body.id}/cancel`).expect(200);

      const repeat = await create(idempotencyKey, body).expect(201);
      expect(repeat.text).toBe(first.text);
      expect(await countOf(body.customerRef)).toBe(1);
    });

    it('makes one shipment when the same request arrives several times at once', async () => {
      const [idempotencyKey, body] = [randomUUID(), withRef(`PO-${randomUUID()}`)];
      const answers = await Promise.all(
        Array.from({ length: 5 }, () => create(idempotencyKey, body).expect(201)),
      );
      expect(new Set(answers.map(({ text }) => text)).size).toBe(1);
      expect(await countOf(body.customerRef)).toBe(1);
    });

    it('lets the request that waits do the work when the first one fails', async () => {
      const idempotency = t.app.get(IdempotencyService);
      const [idempotencyKey, request] = [randomUUID(), { operation: 'test', input: {} }];
      const once = (work: (tx: Tx) => Promise<object>) =>
        idempotency.once(customerId, idempotencyKey, request, work);
      let second: Promise<object> = Promise.resolve({});
      const first = once(async (tx) => {
        const [me] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
        second = once(() => Promise.resolve({ from: 'the second' }));
        await untilSomeoneWaitsFor(t.prisma, me!.pid);
        throw new Error('The first one fails');
      });
      await expect(first).rejects.toThrow('The first one fails');
      expect(await second).toEqual({ from: 'the second' });
      expect(await once(() => Promise.resolve({ from: 'the third' }))).toEqual({
        from: 'the second',
      });
    });

    it('refuses a key that comes with another request', async () => {
      const [idempotencyKey, other] = [randomUUID(), withRef(`PO-${randomUUID()}`)];
      await create(idempotencyKey).expect(201);
      const refused = await create(idempotencyKey, other).expect(409);
      expect(refused.body.error.code).toBe('idempotency_key_reused');
      expect(await countOf(other.customerRef)).toBe(0);
    });

    it('keeps the keys of two accounts apart, and counts all keys of one as the same', async () => {
      const [idempotencyKey, body] = [randomUUID(), withRef(`PO-${randomUUID()}`)];
      const neighbour = await newKey(await t.as('customer', (await t.createCustomer()).id));
      const second = await newKey(await t.as('customer', customerId));
      const mine = (await create(idempotencyKey, body).expect(201)).body;
      const theirs = (await create(idempotencyKey, body, neighbour).expect(201)).body;

      expect(theirs.id).not.toBe(mine.id);
      await get(theirs.id).expect(404);
      expect((await create(idempotencyKey, body, second).expect(201)).body).toEqual(mine);
    });

    it('does not keep a refusal, so the same key works after the reason is gone', async () => {
      const account = await t.createCustomer();
      const accountKey = await newKey(await t.as('customer', account.id));
      const idempotencyKey = randomUUID();
      const setStatus = (status: 'active' | 'suspended') =>
        t.prisma.customer.update({ where: { id: account.id }, data: { status } });

      await setStatus('suspended');
      const refused = await create(idempotencyKey, shipmentBody(), accountKey).expect(409);
      expect(refused.body.error.code).toBe('customer_not_active');
      await setStatus('active');
      await create(idempotencyKey, shipmentBody(), accountKey).expect(201);
    });

    it('needs an Idempotency-Key', async () => {
      for (const sent of [undefined, 'with space', 'x'.repeat(101)]) {
        const call = post(URL, shipmentBody());
        if (sent) call.set('Idempotency-Key', sent);
        const { body } = await call.expect(422);
        expect(body.error.details).toEqual([
          { path: 'Idempotency-Key', message: expect.any(String) },
        ]);
      }
    });

    it('refuses a field that it does not know, however deep', async () => {
      const body = shipmentBody();
      const wrong = [
        { ...body, customerId },
        { ...body, customerref: 'PO-1' },
        { ...body, origin: { ...body.origin, zip: '60607' } },
        { ...body, parcels: [{ ...body.parcels[0], weight: 5 }] },
        { ...body, parcels: [] },
        { ...body, destination: { ...body.destination, country: 'usa' } },
      ];
      for (const value of wrong) await create(randomUUID(), value).expect(422);
    });

    it('refuses text that the database cannot store', async () => {
      const { origin } = shipmentBody();
      for (const name of ['a\0b', 'half an emoji \ud83d']) {
        const body = { ...shipmentBody(), origin: { ...origin, name } };
        const refused = await create(randomUUID(), body).expect(422);
        expect(refused.body.error.details).toEqual([
          { path: 'origin.name', message: expect.any(String) },
        ]);
      }
      const whole = { ...shipmentBody(), origin: { ...origin, name: 'Whole \u{1f69a}' } };
      const { body } = await create(randomUUID(), whole).expect(201);
      expect(body.origin.name).toBe('Whole \u{1f69a}');
    });
  });

  describe('cancel', () => {
    it('stops a shipment, and gives a repeat the same answer', async () => {
      const { id } = await bookedShipment(t, customerId);
      const first = await post(`${URL}/${id}/cancel`, { reason: 'Ordered twice' }).expect(200);
      expect(first.body.status).toBe('cancelled');
      expect(first.body.history.at(-1)).toMatchObject({
        status: 'cancelled',
        reason: 'Ordered twice',
      });
      const repeat = await post(`${URL}/${id}/cancel`, { reason: 'Ordered twice' }).expect(200);
      expect(repeat.body).toEqual(first.body);
    });

    it('refuses a body that is not JSON, instead of losing the reason', async () => {
      const { id } = await bookedShipment(t, customerId);
      const reason = JSON.stringify({ reason: 'Ordered twice' });
      const send = (type: string, body: string) =>
        t
          .anonymous()
          .post(`${URL}/${id}/cancel`)
          .set({ Authorization: `Bearer ${key}`, 'Content-Type': type })
          .send(body);
      const others = [
        ['text/plain', reason],
        ['application/x-www-form-urlencoded', 'reason=Ordered+twice'],
      ] as const;
      for (const [type, body] of others) {
        const refused = await send(type, body).expect(422);
        expect(refused.body.error.details[0].path).toBe('Content-Type');
      }
      const broken = await send('application/json', reason.slice(1)).expect(400);
      expect(broken.body.error.code).toBe('invalid_body');
      const large = JSON.stringify({ reason: 'x'.repeat(1_100_000) });
      const refused = await send('application/json', large).expect(413);
      expect(refused.body.error.code).toBe('invalid_body');
      expect((await get(id).expect(200)).body.status).toBe('booked');
    });

    it('is too late after the pickup', async () => {
      const { id } = await bookedShipment(t, customerId);
      await t.prisma.shipment.update({ where: { id }, data: { status: 'picked_up' } });
      const { body } = await post(`${URL}/${id}/cancel`).expect(409);
      expect(body.error.code).toBe('invalid_transition');
    });

    it('does not reach the shipment of another account', async () => {
      const { id } = await bookedShipment(t, customerId);
      const neighbour = await newKey(await t.as('customer', (await t.createCustomer()).id));
      await post(`${URL}/${id}/cancel`, {}, neighbour).expect(404);
      expect((await get(id).expect(200)).body.status).toBe('booked');
    });
  });

  it('needs the scope "write"', async () => {
    const readOnly = await newKey(await t.as('customer', customerId), ['read']);
    const { id } = await bookedShipment(t, customerId);
    await create(randomUUID(), shipmentBody(), readOnly).expect(403);
    await post(`${URL}/${id}/cancel`, {}, readOnly).expect(403);
  });

  it('forgets an answer after a week', async () => {
    const [old, recent] = [randomUUID(), randomUUID()];
    const age = (idempotencyKey: string, days: number) =>
      t.prisma.idempotencyKey.update({
        where: { customerId_key: { customerId, key: idempotencyKey } },
        data: { createdAt: new Date(Date.now() - days * 24 * 60 * 60_000) },
      });
    for (const idempotencyKey of [old, recent]) await create(idempotencyKey).expect(201);
    await age(old, 7.1);
    await age(recent, 6.9);

    await t.jobs.tick('housekeeping');
    await t.jobs.drain();
    expect(t.jobs.failed).toEqual([]);
    const left = await t.prisma.idempotencyKey.findMany({ where: { key: { in: [old, recent] } } });
    expect(left.map((row) => row.key)).toEqual([recent]);
  });
});
