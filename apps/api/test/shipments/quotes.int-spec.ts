import { startPronghorn } from '@haulboard/carrier-pronghorn';
import type { CreateQuoteRequest, QuoteView, ShipmentDetail } from '@haulboard/contracts';
import { randomUUID } from 'node:crypto';
import {
  CarriersService,
  type CarrierOffer,
  type CarrierRates,
} from '../../src/modules/carriers/carriers.service';
import { createTestApp, type TestApp, type TestClient } from '../support/app';
import { shipmentBody } from '../support/shipments';

const HOUR_MS = 60 * 60 * 1000;

const offer = (
  carrierId: string,
  service: string,
  serviceLevel: CarrierOffer['serviceLevel'],
  amountCents: number,
  transitHours: number,
): CarrierOffer => ({
  carrierId,
  carrierName: carrierId,
  service,
  serviceLevel,
  amountCents,
  currency: 'USD',
  transitHours,
});

const GROUND = offer('pronghorn', 'GROUND', 'standard', 1240, 96);
const EXPRESS = offer('pronghorn', 'EXPRESS', 'express', 2890, 24);
const FREIGHT = offer('tidewater', 'LTL-PRI', 'standard', 14_500, 72);
const SAME_DAY = offer('kestrel', 'SAMEDAY', 'same_day', 1700, 6);

const { origin, destination, parcels } = shipmentBody();
const route: CreateQuoteRequest = { origin, destination, parcels };

describe('quotes', () => {
  let t: TestApp;
  let pronghorn: Awaited<ReturnType<typeof startPronghorn>>;
  let getRates: jest.SpiedFunction<CarriersService['getRates']>;
  let fernwood: { id: string };
  let customer: TestClient;
  let other: TestClient;
  let dispatcher: TestClient;
  let admin: TestClient;

  beforeAll(async () => {
    pronghorn = await startPronghorn();
    // Read when the application starts, so the mock has to run first.
    process.env.PRONGHORN_URL = pronghorn.url;
    t = await createTestApp();
    fernwood = await customerWithPrices();
    customer = await t.as('customer', fernwood.id);
    other = await t.as('customer', (await customerWithPrices()).id);
    dispatcher = await t.as('dispatcher');
    admin = await t.as('admin');
    getRates = jest.spyOn(t.app.get(CarriersService), 'getRates');
  });
  beforeEach(() => {
    getRates.mockReset();
    carriersAnswer({ offers: [EXPRESS, GROUND, FREIGHT, SAME_DAY] });
  });
  afterAll(async () => {
    delete process.env.PRONGHORN_URL;
    await t.close();
    await pronghorn.close();
  });

  const carriersAnswer = ({ offers = [], missing = [] }: Partial<CarrierRates>) =>
    getRates.mockResolvedValue({ offers, missing });

  /** Standard costs 22.00 and express 55.00 with fuel, to any zone. Nothing else is for sale. */
  async function customerWithPrices(): Promise<{ id: string }> {
    const { id } = await t.createCustomer();
    const zones = [1, 2, 3, 4, 5, 6, 7, 8];
    await t.prisma.rateCard.create({
      data: {
        customerId: id,
        name: 'Test prices',
        currency: 'USD',
        validFrom: new Date('2026-01-01T00:00:00Z'),
        fuelSurchargeBps: 1000,
        lines: {
          create: zones.flatMap((zone) => [
            { serviceLevel: 'standard' as const, zone, maxWeightLb: 1000, priceCents: 2000 },
            { serviceLevel: 'express' as const, zone, maxWeightLb: 1000, priceCents: 5000 },
          ]),
        },
      },
    });
    return { id };
  }

  const quote = async (client = customer, body: object = route): Promise<QuoteView> =>
    (await client.post('/api/quotes', body).expect(201)).body;

  const optionOf = ({ options }: QuoteView, carrierService: string) =>
    options.find((option) => option.carrierService === carrierService)!;

  const shipmentsOf = (quoteId: string) => t.prisma.shipment.count({ where: { quoteId } });

  describe('asking for one', () => {
    it('prices each option by its service level, cheapest first', async () => {
      const result = await quote();
      expect(result.options).toMatchObject([
        { carrierService: 'LTL-PRI', serviceLevel: 'standard', priceCents: 2200, transitHours: 72 },
        { carrierService: 'GROUND', serviceLevel: 'standard', priceCents: 2200, transitHours: 96 },
        { carrierService: 'EXPRESS', serviceLevel: 'express', priceCents: 5500, currency: 'USD' },
      ]);
      expect(result).toMatchObject({
        missing: [],
        shipmentId: null,
        customer: { id: fernwood.id },
      });
      const valid = Date.parse(result.expiresAt) - Date.parse(result.createdAt);
      expect(Math.round(valid / HOUR_MS)).toBe(7 * 24);

      const card = await t.prisma.rateCard.findFirstOrThrow({ where: { customerId: fernwood.id } });
      const saved = await t.prisma.quoteOption.findMany({ where: { quoteId: result.id } });
      expect(saved.map((option) => option.rateCardId)).toEqual([card.id, card.id, card.id]);
    });

    it('shows what we pay to staff, and never to customers', async () => {
      const { id, options } = await quote();
      const keys = options.flatMap((option) => Object.keys(option));
      expect(keys.filter((key) => /cost/i.test(key))).toEqual([]);
      const { body } = await dispatcher.get(`/api/quotes/${id}`).expect(200);
      expect(optionOf(body, 'LTL-PRI').cost).toEqual({ cents: 14_500, currency: 'USD' });
    });

    it('offers what is left when a carrier does not answer, and says who is missing', async () => {
      carriersAnswer({
        offers: [GROUND],
        missing: [{ carrierId: 'kestrel', carrierName: 'Kestrel Courier', reason: 'timeout' }],
      });
      const { id } = await quote();
      const { body } = await customer.get(`/api/quotes/${id}`).expect(200);
      expect(body.options).toHaveLength(1);
      expect(body.missing).toEqual([
        { carrier: { id: 'kestrel', name: 'Kestrel Courier' }, reason: 'timeout' },
      ]);
    });

    it('works with a real answer from Pronghorn', async () => {
      getRates.mockRestore();
      try {
        const result = await quote();
        expect(optionOf(result, 'GROUND')).toMatchObject({
          carrier: { id: 'pronghorn' },
          serviceLevel: 'standard',
          priceCents: 2200,
        });
      } finally {
        getRates = jest.spyOn(t.app.get(CarriersService), 'getRates');
      }
    });

    it('does not bother the carriers when we have no price', async () => {
      const { id } = await t.createCustomer();
      await t.prisma.customer.update({ where: { id }, data: { currency: 'XXX' } });
      const client = await t.as('customer', id);
      const noPrice = await client.post('/api/quotes', route).expect(422);
      expect(noPrice.body.error.code).toBe('no_rate');

      const badZip = { ...route, destination: { ...destination, postalCode: 'ABC' } };
      const invalid = await customer.post('/api/quotes', badZip).expect(422);
      expect(invalid.body.error.details[0].path).toBe('destination.postalCode');
      expect(getRates).not.toHaveBeenCalled();
    });

    it('belongs to one customer, and staff have to say which', async () => {
      const forFernwood = await quote(dispatcher, { ...route, customerId: fernwood.id });
      await customer.get(`/api/quotes/${forFernwood.id}`).expect(200);
      await dispatcher.post('/api/quotes', route).expect(403);

      const optionId = forFernwood.options[0]!.id;
      await other.get(`/api/quotes/${forFernwood.id}`).expect(404);
      await other.post(`/api/quotes/${forFernwood.id}/book`, { optionId }).expect(404);
      expect(await shipmentsOf(forFernwood.id)).toBe(0);
    });
  });

  describe('booking', () => {
    it('creates a booked shipment with one leg, at the price of the quote', async () => {
      const { id: customerId } = await customerWithPrices();
      const client = await t.as('customer', customerId);
      const result = await quote(client);
      // Prices that change after the quote do not matter.
      await t.prisma.rateCard.updateMany({
        where: { customerId },
        data: { fuelSurchargeBps: 9000 },
      });
      const optionId = optionOf(result, 'GROUND').id;
      const { body } = await client
        .post(`/api/quotes/${result.id}/book`, { optionId, customerRef: 'PO-7' })
        .expect(201);

      const shipment: ShipmentDetail = body;
      expect(shipment).toMatchObject({
        status: 'booked',
        serviceLevel: 'standard',
        priceCents: 2200,
        fuelCents: 200,
        currency: 'USD',
        customerRef: 'PO-7',
        origin,
        destination,
        parcels,
        legs: [{ carrier: { id: 'pronghorn' }, carrierService: 'GROUND', status: 'booked' }],
        history: [{ to: 'created' }, { from: 'created', to: 'booked' }],
      });
      const promise = Date.parse(shipment.promisedAt!) - Date.parse(shipment.bookedAt!);
      expect(Math.round(promise / HOUR_MS)).toBe(96);

      const events = await t.prisma.outboxEvent.findMany({
        where: { aggregateId: shipment.id },
        orderBy: { id: 'asc' },
      });
      expect(events.map(({ type }) => type)).toEqual([
        'shipment.created',
        'shipment.status_changed',
        'shipment.booked',
      ]);
      const { body: booked } = await client.get(`/api/quotes/${result.id}`).expect(200);
      expect(booked.shipmentId).toBe(shipment.id);

      const audit = await t.prisma.auditLog.findMany({
        where: { entityType: 'shipment', entityId: shipment.id },
        orderBy: { id: 'asc' },
      });
      const { reference } = shipment;
      const actorId = client.userId;
      expect(audit).toMatchObject([
        { action: 'shipment.created', actorId, details: { reference } },
        { action: 'shipment.booked', actorId, details: { reference, from: 'created' } },
      ]);
    });

    it('books once, even with two clicks at the same time', async () => {
      const result = await quote();
      const book = (service: string) =>
        customer.post(`/api/quotes/${result.id}/book`, { optionId: optionOf(result, service).id });
      const answers = await Promise.all([book('GROUND'), book('EXPRESS'), book('GROUND')]);

      expect(answers.map(({ status }) => status).sort()).toEqual([201, 409, 409]);
      const winner = answers.find(({ status }) => status === 201)!;
      for (const { body } of answers.filter(({ status }) => status === 409)) {
        expect(body.error).toMatchObject({
          code: 'quote_booked',
          details: { shipmentId: winner.body.id },
        });
      }
      expect(await shipmentsOf(result.id)).toBe(1);
    });

    it('refuses a quote that has expired', async () => {
      const { id, options } = await quote();
      await t.prisma.quote.update({ where: { id }, data: { expiresAt: new Date() } });
      const res = await customer
        .post(`/api/quotes/${id}/book`, { optionId: options[0]!.id })
        .expect(409);
      expect(res.body.error.code).toBe('quote_expired');
      expect(await shipmentsOf(id)).toBe(0);
    });

    it('refuses an option of another quote', async () => {
      const [mine, another] = [await quote(), await quote()];
      for (const optionId of [another.options[0]!.id, randomUUID()]) {
        const res = await customer.post(`/api/quotes/${mine.id}/book`, { optionId }).expect(422);
        expect(res.body.error.details[0].path).toBe('optionId');
      }
      expect(await shipmentsOf(mine.id)).toBe(0);
    });

    it('refuses a carrier that was switched off after the quote', async () => {
      const result = await quote();
      const optionId = optionOf(result, 'GROUND').id;
      const setActive = (active: boolean) =>
        t.prisma.carrier.update({ where: { id: 'pronghorn' }, data: { active } });
      await setActive(false);
      try {
        const res = await customer.post(`/api/quotes/${result.id}/book`, { optionId }).expect(409);
        expect(res.body.error.code).toBe('carrier_not_active');
        expect(await shipmentsOf(result.id)).toBe(0);
      } finally {
        await setActive(true);
      }
    });

    it('refuses a customer who was suspended after the quote', async () => {
      const { id: customerId } = await customerWithPrices();
      const client = await t.as('customer', customerId);
      const { id, options } = await quote(client);
      await admin.post(`/api/customers/${customerId}/suspend`, { reason: 'Unpaid' }).expect(200);

      for (const caller of [client, dispatcher]) {
        const res = await caller
          .post(`/api/quotes/${id}/book`, { optionId: options[0]!.id })
          .expect(409);
        expect(res.body.error.code).toBe('customer_not_active');
      }
      expect(await shipmentsOf(id)).toBe(0);
      await client.post('/api/quotes', route).expect(409);
    });
  });

  describe('for a shipment that exists', () => {
    const create = async (client = customer, body: object = shipmentBody()) =>
      (await client.post('/api/shipments', body).expect(201)).body as ShipmentDetail;
    const quoteFor = async ({ id }: { id: string }, client = customer): Promise<QuoteView> =>
      (await client.post(`/api/shipments/${id}/quotes`).expect(201)).body;
    const book = (result: QuoteView, service: string, body: object = {}) =>
      customer.post(`/api/quotes/${result.id}/book`, {
        optionId: optionOf(result, service).id,
        ...body,
      });

    it('compares the carriers for its route and parcels, and books that shipment', async () => {
      const shipment = await create(customer, shipmentBody({ customerRef: 'PO-7781' }));
      const result = await quoteFor(shipment);
      expect(result).toMatchObject({
        origin,
        destination,
        parcels,
        forShipmentId: shipment.id,
        shipmentId: null,
      });

      const { body } = await book(result, 'EXPRESS').expect(201);
      expect(body).toMatchObject({
        id: shipment.id,
        reference: shipment.reference,
        customerRef: 'PO-7781',
        status: 'booked',
        serviceLevel: 'express',
        priceCents: 5500,
        fuelCents: 500,
        parcels: shipment.parcels,
        legs: [{ carrier: { id: 'pronghorn' }, carrierService: 'EXPRESS', status: 'booked' }],
        history: [{ to: 'created' }, { from: 'created', to: 'booked' }],
      });
      expect(body.promisedAt).not.toBeNull();
      const { body: after } = await customer.get(`/api/quotes/${result.id}`).expect(200);
      expect(after.shipmentId).toBe(shipment.id);
    });

    it('books it once, even from two quotes at the same time', async () => {
      const shipment = await create();
      const [first, second] = [await quoteFor(shipment), await quoteFor(shipment)];
      const answers = await Promise.all([book(first, 'GROUND'), book(second, 'EXPRESS')]);
      expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
      const loser = answers.find(({ status }) => status === 409)!;
      expect(loser.body.error.code).toBe('shipment_not_open');
      expect(await t.prisma.shipmentLeg.count({ where: { shipmentId: shipment.id } })).toBe(1);
      await customer.post(`/api/shipments/${shipment.id}/quotes`).expect(409);
    });

    it('is too late once the shipment was cancelled', async () => {
      const shipment = await create();
      const result = await quoteFor(shipment);
      await customer.post(`/api/shipments/${shipment.id}/cancel`).expect(200);
      const { body } = await book(result, 'GROUND').expect(409);
      expect(body.error.code).toBe('shipment_not_open');
      const row = await t.prisma.shipment.findUniqueOrThrow({ where: { id: shipment.id } });
      expect(row).toMatchObject({ status: 'cancelled', priceCents: null, quoteId: null });
    });

    it('refuses a customer who was suspended after the quote', async () => {
      const { id: customerId } = await customerWithPrices();
      const shipment = await create(dispatcher, shipmentBody({ customerId }));
      const result = await quoteFor(shipment, dispatcher);
      await admin.post(`/api/customers/${customerId}/suspend`, { reason: 'Unpaid' }).expect(200);
      const { body } = await dispatcher
        .post(`/api/quotes/${result.id}/book`, { optionId: result.options[0]!.id })
        .expect(409);
      expect(body.error.code).toBe('customer_not_active');
      await dispatcher.post(`/api/shipments/${shipment.id}/quotes`).expect(409);
    });

    it("is not for another customer's shipment", async () => {
      const { id } = await create();
      await other.post(`/api/shipments/${id}/quotes`).expect(404);
      await dispatcher.post(`/api/shipments/${id}/quotes`).expect(201);
      await (await t.as('warehouse')).post(`/api/shipments/${id}/quotes`).expect(403);
    });
  });
});
