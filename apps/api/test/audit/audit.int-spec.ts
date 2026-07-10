import type { AuditLogEntry } from '@haulboard/contracts';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../../src/platform/audit/audit.service';
import { systemContext } from '../../src/platform/auth/auth-context';
import { createTestApp, type TestApp, type TestClient } from '../support/app';
import { shipmentBody } from '../support/shipments';

describe('audit log', () => {
  let t: TestApp;
  let admin: TestClient;
  beforeAll(async () => {
    t = await createTestApp();
    admin = await t.as('admin');
  });
  afterAll(() => t.close());

  const list = async (client: TestClient, query: Record<string, string>) => {
    const res = await client.get(`/api/audit?${new URLSearchParams(query)}`).expect(200);
    return res.body as { items: AuditLogEntry[]; nextCursor: string | null };
  };

  it('shows admins who did what, with names', async () => {
    const user = await t.as('driver');
    await admin.post(`/api/users/${user.userId}/disable`).expect(200);

    const { items } = await list(admin, { entityType: 'user', entityId: user.userId });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      action: 'user.disabled',
      actor: { type: 'user', id: admin.userId, name: 'admin' },
      ip: expect.any(String),
    });
  });

  it('filters by action, actor and time, and keeps the filters on the next page', async () => {
    const actor = await t.as('admin');
    const targets = [await t.as('driver'), await t.as('driver'), await t.as('driver')];
    for (const { userId } of targets) await actor.post(`/api/users/${userId}/disable`).expect(200);
    await actor.post(`/api/users/${targets[0]!.userId}/enable`).expect(200);

    const query = { actorId: actor.userId, action: 'user.disabled', limit: '2' };
    const first = await list(actor, query);
    const second = await list(actor, { ...query, cursor: first.nextCursor! });
    const seen = [...first.items, ...second.items].map((entry) => entry.entity.id);
    expect(seen).toEqual(targets.map(({ userId }) => userId).reverse());
    expect(second.nextCursor).toBeNull();

    const middle = first.items[1]!.createdAt;
    const until = await list(actor, { ...query, limit: '10', to: middle });
    const since = await list(actor, { ...query, limit: '10', from: middle });
    expect(until.items).toHaveLength(1);
    expect(since.items).toHaveLength(2);
  });

  it('shows customers their own account only, whatever they ask for', async () => {
    const [ours, theirs] = [await t.createCustomer(), await t.createCustomer()];
    const [client, neighbour] = [
      await t.as('customer', ours.id),
      await t.as('customer', theirs.id),
    ];
    for (const { userId } of [client, neighbour]) {
      const colleague = await t.as('customer', userId === client.userId ? ours.id : theirs.id);
      await admin.post(`/api/users/${colleague.userId}/disable`).expect(200);
    }

    const queries: Record<string, string>[] = [
      {},
      { customerId: theirs.id },
      { entityType: 'user' },
    ];
    for (const query of queries) {
      const { items } = await list(client, query);
      expect(items).toHaveLength(1);
      expect(items[0]!.customerId).toBe(ours.id);
    }
    expect((await list(neighbour, {})).items[0]!.customerId).toBe(theirs.id);
  });

  it('tells customers what we did, but not who, from where, or our notes', async () => {
    const customer = await t.createCustomer();
    const client = await t.as('customer', customer.id);
    const audit = t.app.get(AuditService);
    const entry = {
      action: 'customer.note_added',
      entity: { type: 'customer', id: customer.id },
      customerId: customer.id,
      details: { note: 'pays late' },
    };
    await audit.record(
      { kind: 'user', actorId: admin.userId, role: 'admin', customerId: null, ip: '10.0.0.1' },
      entry,
    );
    await audit.record(systemContext('billing'), entry);
    await audit.record(
      {
        kind: 'user',
        actorId: client.userId,
        role: 'customer',
        customerId: customer.id,
        ip: '::1',
      },
      { ...entry, details: { note: 'our own' } },
    );

    const { items } = await list(client, {});
    const [own, system, staff] = items;
    expect(own).toMatchObject({
      actor: { type: 'user', id: client.userId, name: 'customer' },
      details: { note: 'our own' },
      ip: '::1',
    });
    for (const hidden of [system, staff]) {
      expect(hidden).toMatchObject({ actor: { id: null, name: null }, details: null, ip: null });
    }
    for (const actorId of [admin.userId, 'billing']) {
      await client.get(`/api/audit?actorId=${actorId}`).expect(422);
    }
    expect((await list(admin, { customerId: customer.id })).items[2]!.details).toEqual({
      note: 'pays late',
    });
  });

  it('names the person behind each decision about a shipment', async () => {
    const [ours, theirs] = [await t.createCustomer(), await t.createCustomer()];
    const client = await t.as('customer', ours.id);
    const neighbour = await t.as('customer', theirs.id);
    const { body: shipment } = await client.post('/api/shipments', shipmentBody()).expect(201);
    const reason = 'Ordered twice';
    await client.post(`/api/shipments/${shipment.id}/cancel`, { reason }).expect(200);

    const { reference } = shipment;
    const actor = { type: 'user', id: client.userId, name: 'customer' };
    const expected = [
      { action: 'shipment.cancelled', actor, details: { reference, from: 'created', reason } },
      { action: 'shipment.created', actor, details: { reference } },
    ];
    const query = { entityType: 'shipment', entityId: shipment.id };
    expect((await list(client, query)).items).toMatchObject(expected);
    expect((await list(admin, { ...query, actorId: client.userId })).items).toMatchObject(expected);
    expect((await list(neighbour, query)).items).toEqual([]);
  });

  it('is closed to everyone else', async () => {
    for (const role of ['dispatcher', 'warehouse', 'driver', 'billing'] as const) {
      await (await t.as(role)).get('/api/audit').expect(403);
    }
    await t.anonymous().get('/api/audit').expect(401);
  });

  it('refuses a cursor that it did not make', async () => {
    const forged = Buffer.from(`${new Date().toISOString()}|${randomUUID()}`).toString('base64url');
    await admin.get(`/api/audit?cursor=${forged}`).expect(422);
    await admin.get('/api/audit?from=yesterday').expect(422);
  });
});
