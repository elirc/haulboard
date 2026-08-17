import type { CustomerView, Page, SavedAddress } from '@haulboard/contracts';
import { randomUUID } from 'node:crypto';
import { createTestApp, type TestApp, type TestClient } from '../support/app';
import { address, shipmentBody } from '../support/shipments';

const newCode = () => `C-${randomUUID().slice(0, 8).toUpperCase()}`;

describe('customers', () => {
  let t: TestApp;
  let fernwood: { id: string; code: string };
  let quillon: { id: string; code: string };
  let customer: TestClient;
  let other: TestClient;
  let admin: TestClient;
  let dispatcher: TestClient;

  beforeAll(async () => {
    t = await createTestApp();
    fernwood = await t.createCustomer('Fernwood');
    quillon = await t.createCustomer('Quillon');
    customer = await t.as('customer', fernwood.id);
    other = await t.as('customer', quillon.id);
    admin = await t.as('admin');
    dispatcher = await t.as('dispatcher');
  });
  afterAll(() => t.close());

  const auditRows = async (id: string, entityType = 'customer') => {
    const rows = await t.prisma.auditLog.findMany({
      where: { entityType, entityId: id },
      orderBy: { id: 'asc' },
    });
    return rows.map(({ action, actorId, details }) => ({ action, actorId, details }));
  };

  describe('reading', () => {
    it('shows customers their own account and hides the others', async () => {
      const res = await customer.get(`/api/customers/${fernwood.id}`).expect(200);
      expect(res.body).toMatchObject({ code: fernwood.code, status: 'active', currency: 'USD' });
      await other.get(`/api/customers/${fernwood.id}`).expect(404);
      await customer.get(`/api/customers/${randomUUID()}`).expect(404);
    });

    it('lists accounts for staff only', async () => {
      const res = await dispatcher
        .get(`/api/customers?q=${quillon.code.toLowerCase()}`)
        .expect(200);
      const page: Page<CustomerView> = res.body;
      expect(page.items.map(({ id }) => id)).toEqual([quillon.id]);

      await customer.get('/api/customers').expect(403);
      const driver = await t.as('driver');
      await driver.get('/api/customers').expect(403);
    });
  });

  describe('creating', () => {
    it('fills in the defaults and writes an audit row', async () => {
      const code = newCode();
      const res = await admin
        .post('/api/customers', {
          code: code.toLowerCase(),
          name: 'Marlow Lamps',
          billingEmail: 'Billing@Marlow.example',
        })
        .expect(201);
      expect(res.body).toMatchObject({
        code,
        status: 'active',
        billingEmail: 'billing@marlow.example',
        currency: 'USD',
        paymentTermsDays: 30,
        billingCycle: 'monthly',
      });
      expect(await auditRows(res.body.id)).toEqual([
        { action: 'customer.created', actorId: admin.userId, details: { code } },
      ]);
    });

    it('takes an account that wants an invoice after each delivery', async () => {
      const body = { code: newCode(), name: 'Sable Tea', billingEmail: 'pay@sable.example' };
      const wrong = await admin
        .post('/api/customers', { ...body, billingCycle: 'weekly' })
        .expect(422);
      expect(wrong.body.error.details).toMatchObject([{ path: 'billingCycle' }]);

      const res = await admin
        .post('/api/customers', { ...body, billingCycle: 'per_delivery' })
        .expect(201);
      const read = await admin.get(`/api/customers/${res.body.id}`).expect(200);
      expect(read.body.billingCycle).toBe('per_delivery');
    });

    it('explains a code that is taken', async () => {
      const body = { code: fernwood.code, name: 'Copy', billingEmail: 'copy@customer.example' };
      const res = await admin.post('/api/customers', body).expect(409);
      expect(res.body.error.code).toBe('code_taken');
      expect(res.body.error.message).toContain(fernwood.code);
    });

    it('is for admins', async () => {
      const body = { code: newCode(), name: 'Nope', billingEmail: 'nope@customer.example' };
      await dispatcher.post('/api/customers', body).expect(403);
      await customer.post('/api/customers', body).expect(403);
    });
  });

  describe('suspending', () => {
    it('stops new shipments until it is lifted, whoever creates them', async () => {
      const { id, code } = await t.createCustomer();
      const client = await t.as('customer', id);
      const created = await client.post('/api/shipments', shipmentBody()).expect(201);

      const res = await admin
        .post(`/api/customers/${id}/suspend`, { reason: 'Invoice 90 days late' })
        .expect(200);
      expect(res.body.status).toBe('suspended');
      const refused = await client.post('/api/shipments', shipmentBody()).expect(409);
      expect(refused.body.error.code).toBe('customer_not_active');
      await dispatcher.post('/api/shipments', shipmentBody({ customerId: id })).expect(409);

      // People can still sign in, see what they have and cancel it.
      const signedInLater = await t.as('customer', id);
      await signedInLater.get(`/api/shipments/${created.body.id}`).expect(200);
      await signedInLater.post(`/api/shipments/${created.body.id}/cancel`).expect(200);

      await admin.post(`/api/customers/${id}/reactivate`).expect(200);
      await client.post('/api/shipments', shipmentBody()).expect(201);
      expect(await auditRows(id)).toEqual([
        {
          action: 'customer.suspended',
          actorId: admin.userId,
          details: { code, reason: 'Invoice 90 days late' },
        },
        { action: 'customer.reactivated', actorId: admin.userId, details: { code } },
      ]);
    });

    it('needs a reason, and an account that is active', async () => {
      const { id } = await t.createCustomer();
      const url = `/api/customers/${id}/suspend`;
      await admin.post(url, {}).expect(422);
      await admin.post(`/api/customers/${id}/reactivate`).expect(409);
      await admin.post(`/api/customers/${randomUUID()}/suspend`, { reason: 'x' }).expect(404);

      const both = await Promise.all([
        admin.post(url, { reason: 'First' }),
        admin.post(url, { reason: 'Second' }),
      ]);
      expect(both.map((res) => res.status).sort()).toEqual([200, 409]);
      expect(await auditRows(id)).toHaveLength(1);
    });

    it('is for admins', async () => {
      const url = `/api/customers/${fernwood.id}/suspend`;
      await dispatcher.post(url, { reason: 'x' }).expect(403);
      await customer.post(url, { reason: 'x' }).expect(403);
    });
  });

  describe('saved addresses', () => {
    const save = async (client: TestClient, accountId: string, label: string) => {
      const body = { label, ...address() };
      const res = await client.post(`/api/customers/${accountId}/addresses`, body).expect(201);
      return res.body as SavedAddress;
    };

    const labels = async (client: TestClient, accountId: string) => {
      const res = await client.get(`/api/customers/${accountId}/addresses`).expect(200);
      return (res.body as Page<SavedAddress>).items.map(({ label }) => label);
    };

    it('can be added, changed and archived, but not lost', async () => {
      const { id: accountId } = await t.createCustomer();
      const client = await t.as('customer', accountId);
      const main = await save(client, accountId, 'Main warehouse');
      await save(client, accountId, 'Shop');
      const url = `/api/customers/${accountId}/addresses/${main.id}`;

      const withDock = { label: 'Main', ...address(), line2: 'Dock 4' };
      const changed = await client.put(url, withDock).expect(200);
      expect(changed.body).toMatchObject({ label: 'Main', line2: 'Dock 4' });
      const cleared = await client.put(url, { label: 'Main', ...address() }).expect(200);
      expect(cleared.body).not.toHaveProperty('line2');
      expect(await labels(client, accountId)).toEqual(['Shop', 'Main']);

      await client.post(`${url}/archive`).expect(204);
      expect(await labels(client, accountId)).toEqual(['Shop']);
      await client.put(url, withDock).expect(404);
      await client.post(`${url}/archive`).expect(404);
      const row = await t.prisma.customerAddress.findUniqueOrThrow({ where: { id: main.id } });
      expect(row.archivedAt).not.toBeNull();

      const rows = await auditRows(main.id, 'customer_address');
      expect(new Set(rows.map(({ actorId }) => actorId))).toEqual(new Set([client.userId]));
      expect(rows).toMatchObject([
        { action: 'address.created', details: { label: 'Main warehouse' } },
        {
          action: 'address.replaced',
          details: {
            label: 'Main',
            previous: { ...address(), label: 'Main warehouse', line2: null },
          },
        },
        {
          action: 'address.replaced',
          details: { label: 'Main', previous: { ...address(), label: 'Main', line2: 'Dock 4' } },
        },
        { action: 'address.archived', details: { label: 'Main' } },
      ]);
    });

    it('remembers every address when two changes come at once', async () => {
      const { id } = await save(customer, fernwood.id, 'Old');
      const url = `/api/customers/${fernwood.id}/addresses/${id}`;
      await Promise.all(
        ['First', 'Second'].map((label) => customer.put(url, { label, ...address() }).expect(200)),
      );
      const [, one, two] = await auditRows(id, 'customer_address');
      const { label } = one!.details as { label: string };
      expect(one!.details).toMatchObject({ previous: { label: 'Old' } });
      expect(two!.details).toMatchObject({ previous: { label } });
    });

    it('belong to one customer', async () => {
      const mine = await save(customer, fernwood.id, 'Main');
      const base = `/api/customers/${fernwood.id}/addresses`;
      const body = { label: 'Taken over', ...address() };
      await other.get(base).expect(404);
      await other.post(base, body).expect(404);
      await other.put(`${base}/${mine.id}`, body).expect(404);
      await other.post(`${base}/${mine.id}/archive`).expect(404);

      // The right account in the path does not help with somebody else's address.
      const viaOwnAccount = `/api/customers/${quillon.id}/addresses/${mine.id}`;
      await other.put(viaOwnAccount, body).expect(404);
      await other.post(`${viaOwnAccount}/archive`).expect(404);
      expect(await labels(customer, fernwood.id)).toContain('Main');
    });

    it('can be read by a dispatcher, but only the customer changes them', async () => {
      await save(customer, fernwood.id, 'Phone order');
      expect(await labels(dispatcher, fernwood.id)).toContain('Phone order');
      const body = { label: 'Mine', ...address() };
      await dispatcher.post(`/api/customers/${fernwood.id}/addresses`, body).expect(403);
    });
  });
});
