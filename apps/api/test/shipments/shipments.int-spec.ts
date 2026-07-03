import type { Page, ShipmentDetail, ShipmentSummary } from '@haulboard/contracts';
import { randomUUID } from 'node:crypto';
import { createTestApp, type TestApp, type TestClient } from '../support/app';
import { bookedShipment, shipmentBody } from '../support/shipments';

describe('shipments', () => {
  let t: TestApp;
  let fernwood: { id: string; code: string };
  let quillon: { id: string; code: string };
  let customer: TestClient;
  let other: TestClient;
  let dispatcher: TestClient;

  beforeAll(async () => {
    t = await createTestApp();
    fernwood = await t.createCustomer('Fernwood');
    quillon = await t.createCustomer('Quillon');
    customer = await t.as('customer', fernwood.id);
    other = await t.as('customer', quillon.id);
    dispatcher = await t.as('dispatcher');
  });
  afterAll(() => t.close());

  const create = async (client: TestClient, overrides = {}): Promise<ShipmentDetail> =>
    (await client.post('/api/shipments', shipmentBody(overrides)).expect(201)).body;

  const list = async (client: TestClient, query: string): Promise<Page<ShipmentSummary>> =>
    (await client.get(`/api/shipments?${query}`).expect(200)).body;

  describe('creating', () => {
    it('starts as created, with parcels, a history entry and an event', async () => {
      const shipment = await create(customer, { customerRef: 'PO-1001' });
      expect(shipment).toMatchObject({
        status: 'created',
        serviceLevel: 'standard',
        customerRef: 'PO-1001',
        customer: { id: fernwood.id, code: fernwood.code, name: 'Fernwood' },
        legs: [],
      });
      expect(shipment.reference).toMatch(/^SHP-\d{8}$/);
      expect(shipment.parcels).toHaveLength(1);
      expect(shipment.history).toEqual([
        expect.objectContaining({ from: null, to: 'created', source: 'user' }),
      ]);

      const event = await t.prisma.outboxEvent.findFirstOrThrow({
        where: { aggregateId: shipment.id },
      });
      expect(event).toMatchObject({ type: 'shipment.created', customerId: fernwood.id });
      expect(event.payload).toEqual({
        reference: shipment.reference,
        origin: { city: 'Chicago', region: 'IL', postalCode: '60607', country: 'US' },
        destination: { city: 'Denver', region: 'CO', postalCode: '80202', country: 'US' },
      });
    });

    it('ignores the account that a customer names', async () => {
      const shipment = await create(customer, { customerId: quillon.id });
      expect(shipment.customer.id).toBe(fernwood.id);
    });

    it('makes a dispatcher name an account that exists', async () => {
      expect((await create(dispatcher, { customerId: quillon.id })).customer.id).toBe(quillon.id);
      await dispatcher.post('/api/shipments', shipmentBody()).expect(403);
      await dispatcher
        .post('/api/shipments', shipmentBody({ customerId: randomUUID() }))
        .expect(422);
    });

    it('refuses an account that is not active', async () => {
      const { id } = await t.createCustomer();
      const client = await t.as('customer', id);
      await t.prisma.customer.update({ where: { id }, data: { status: 'suspended' } });
      const res = await client.post('/api/shipments', shipmentBody()).expect(409);
      expect(res.body.error.code).toBe('customer_not_active');
    });

    it('is not for warehouse, billing or drivers', async () => {
      for (const role of ['warehouse', 'billing', 'driver'] as const) {
        const client = await t.as(role);
        await client.post('/api/shipments', shipmentBody()).expect(403);
      }
    });
  });

  describe('reading', () => {
    it("answers 404 for another customer's shipment, as for one that does not exist", async () => {
      const { id } = await create(customer);
      await customer.get(`/api/shipments/${id}`).expect(200);
      await dispatcher.get(`/api/shipments/${id}`).expect(200);
      await other.get(`/api/shipments/${id}`).expect(404);
      await customer.get(`/api/shipments/${randomUUID()}`).expect(404);
      await customer.get('/api/shipments/not-an-id').expect(404);
    });

    it('names the carrier of each leg, in travel order', async () => {
      const { id, legIds } = await bookedShipment(t, fernwood.id, ['tidewater', 'own_fleet']);
      const { body } = await customer.get(`/api/shipments/${id}`).expect(200);
      const shipment: ShipmentDetail = body;
      expect(shipment.legs.map((leg) => leg.id)).toEqual(legIds);
      expect(shipment.legs[0]).toMatchObject({
        sequence: 1,
        status: 'booked',
        carrier: { id: 'tidewater', name: expect.any(String) },
      });
      expect(shipment.bookedAt).not.toBeNull();
    });

    it('shows customers only their own shipments, whatever they filter by', async () => {
      const mine = await create(customer);
      const theirs = await create(other);
      const page = await list(customer, `customerId=${quillon.id}&limit=100`);
      const ids = page.items.map((item) => item.id);
      expect(ids).toContain(mine.id);
      expect(ids).not.toContain(theirs.id);
    });

    it('keeps drivers out', async () => {
      const driver = await t.as('driver');
      await driver.get('/api/shipments').expect(403);
    });

    it('filters by status, account and time', async () => {
      const account = await t.createCustomer();
      const first = await create(dispatcher, { customerId: account.id });
      const second = await create(dispatcher, { customerId: account.id });
      await dispatcher.post(`/api/shipments/${first.id}/cancel`).expect(200);
      const ids = async (query: string) =>
        (await list(dispatcher, `customerId=${account.id}&${query}`)).items.map(({ id }) => id);

      expect(await ids('')).toEqual([second.id, first.id]);
      expect(await ids('status=cancelled')).toEqual([first.id]);
      expect(await ids(`createdFrom=${second.createdAt}`)).toContain(second.id);
      expect(await ids(`createdTo=${first.createdAt}`)).toEqual([]);
      await dispatcher.get('/api/shipments?status=lost').expect(422);
    });

    it('searches both references, in any case and without wildcards', async () => {
      const tag = randomUUID().slice(0, 8);
      const match = await create(customer, { customerRef: `Order_${tag}` });
      await create(customer, { customerRef: `OrderX${tag}` });
      const ids = async (q: string) =>
        (await list(customer, `q=${encodeURIComponent(q)}`)).items.map(({ id }) => id);

      expect(await ids(`order_${tag}`)).toEqual([match.id]);
      expect(await ids(match.reference.toLowerCase())).toEqual([match.id]);
      await expect(list(other, `q=${tag}`).then((page) => page.items)).resolves.toEqual([]);
    });

    it('keeps the search on the next page, and shows every row once', async () => {
      const tag = randomUUID().slice(0, 8);
      const wanted: string[] = [];
      for (let i = 0; i < 3; i++) {
        wanted.unshift((await create(customer, { customerRef: `${tag}-${i}` })).id);
        await create(customer);
      }

      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const page: Page<ShipmentSummary> = await list(
          customer,
          `q=${tag}&limit=2${cursor ? `&cursor=${cursor}` : ''}`,
        );
        seen.push(...page.items.map(({ id }) => id));
        cursor = page.nextCursor;
      } while (cursor);
      expect(seen).toEqual(wanted);
    });
  });

  describe('cancelling', () => {
    it('cancels once, with the reason in the history and in the event', async () => {
      const { id, reference } = await create(customer);
      const url = `/api/shipments/${id}/cancel`;
      const res = await customer.post(url, { reason: 'Ordered twice' }).expect(200);
      expect(res.body.status).toBe('cancelled');
      expect(res.body.history.at(-1)).toMatchObject({
        from: 'created',
        to: 'cancelled',
        reason: 'Ordered twice',
      });

      const event = await t.prisma.outboxEvent.findFirstOrThrow({
        where: { aggregateId: id, type: 'shipment.cancelled' },
      });
      expect(event.payload).toEqual({
        reference,
        reason: 'Ordered twice',
        cancelledBy: 'customer',
      });

      const again = await customer.post(url).expect(409);
      expect(again.body.error.code).toBe('invalid_transition');
    });

    it("cannot cancel another customer's shipment", async () => {
      const { id } = await create(customer);
      await other.post(`/api/shipments/${id}/cancel`).expect(404);
      const { status } = await t.prisma.shipment.findUniqueOrThrow({ where: { id } });
      expect(status).toBe('created');
    });

    it('leaves an exception to a dispatcher', async () => {
      const { id } = await bookedShipment(t, fernwood.id);
      await t.prisma.shipment.update({ where: { id }, data: { status: 'exception' } });
      await customer.post(`/api/shipments/${id}/cancel`).expect(409);
      await dispatcher.post(`/api/shipments/${id}/cancel`).expect(200);
    });
  });
});
