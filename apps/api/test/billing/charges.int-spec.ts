import type { AddChargeInput, ChargeView, DomainEvent } from '@haulboard/contracts';
import { randomInt, randomUUID } from 'node:crypto';
import { BillingConsumer } from '../../src/modules/billing/billing.consumer';
import { InvoicesRepository } from '../../src/modules/billing/invoices.repository';
import {
  ShipmentStatusService,
  type ShipmentTransition,
} from '../../src/modules/shipments/shipment-status.service';
import { systemContext, type Caller } from '../../src/platform/auth/auth-context';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { createTestApp, type TestApp, type TestClient } from '../support/app';
import { bookedShipment } from '../support/shipments';

/** "No currency" in ISO 4217, so there is no rate card for it, not even a default one. */
const NO_CURRENCY = 'XXX';
const ZONES = [1, 2, 3, 4, 5, 6, 7, 8];

describe('charges', () => {
  let t: TestApp;
  let status: ShipmentStatusService;

  beforeAll(async () => {
    t = await createTestApp({ consumers: ['billing'] });
    status = t.app.get(ShipmentStatusService);
  });
  afterAll(() => t.close());

  /** Everything costs 10.00 plus 12.5% fuel, in any zone. */
  const customerWithCard = async (): Promise<string> => {
    const { id } = await t.createCustomer();
    await t.prisma.rateCard.create({
      data: {
        customerId: id,
        name: 'Test prices',
        currency: 'USD',
        validFrom: new Date('2026-01-01T00:00:00Z'),
        fuelSurchargeBps: 1250,
        lines: {
          create: ZONES.map((zone) => ({
            serviceLevel: 'standard',
            zone,
            maxWeightLb: 150,
            priceCents: 1000,
          })),
        },
      },
    });
    return id;
  };

  const booked = async (
    customerId: string,
    {
      trackingNumber,
      ...data
    }: {
      priceCents?: number | null;
      fuelCents?: number;
      currency?: string;
      trackingNumber?: string;
    } = {},
  ): Promise<{ id: string; legId: string }> => {
    const { id, legIds } = await bookedShipment(t, customerId);
    const legId = legIds[0]!;
    await t.prisma.shipment.update({ where: { id }, data });
    await t.prisma.shipmentLeg.update({ where: { id: legId }, data: { trackingNumber } });
    return { id, legId };
  };

  const deliver = (legId: string, occurredAt = new Date()) =>
    t.app.get(PrismaService).transaction((tx) =>
      status.recordLegStatus(tx, systemContext('test'), {
        legId,
        status: 'delivered',
        source: 'carrier:pronghorn',
        occurredAt,
      }),
    );

  const dispatcher: Caller = {
    kind: 'user',
    actorId: randomUUID(),
    role: 'dispatcher',
    customerId: null,
  };
  const change = (request: ShipmentTransition, caller: Caller = dispatcher) =>
    t.app.get(PrismaService).transaction((tx) => status.transition(tx, caller, request));
  const reopen = (shipmentId: string) =>
    change({ shipmentId, to: 'exception', reason: 'Wrong address' });
  /** Later than the reopening, so it is a new attempt and not the old scan again. */
  const soon = () => new Date(Date.now() + 60_000);

  /** "base 1000", "fuel 125" */
  const charged = async (shipmentId: string): Promise<string[]> => {
    const rows = await t.prisma.charge.findMany({ where: { shipmentId } });
    return rows.map(({ type, amountCents }) => `${type} ${amountCents}`).sort();
  };

  describe('for a delivery', () => {
    it('come from the rate card when no price was agreed', async () => {
      const customerId = await customerWithCard();
      const { id, legId } = await booked(customerId, { priceCents: null });
      const deliveredAt = new Date('2026-06-30T23:59:30Z');
      await deliver(legId, deliveredAt);
      await t.settle();

      expect(await charged(id)).toEqual(['base 1000', 'fuel 125']);
      const base = await t.prisma.charge.findFirstOrThrow({
        where: { shipmentId: id, type: 'base' },
      });
      // The time of the delivery, not of the report: it decides which invoices can take it.
      expect(base).toMatchObject({
        customerId,
        currency: 'USD',
        description: 'Transport, standard',
        incurredAt: deliveredAt,
      });
    });

    it('are the two parts of the price that was agreed, whatever the rate card says now', async () => {
      const { id, legId } = await booked(await customerWithCard(), {
        priceCents: 9999,
        fuelCents: 999,
      });
      await deliver(legId);
      await t.settle();
      expect(await charged(id)).toEqual(['base 9000', 'fuel 999']);
    });

    it('are one charge when the agreed price has no fuel part', async () => {
      const { id, legId } = await booked((await t.createCustomer()).id, {
        priceCents: 2500,
        currency: NO_CURRENCY,
      });
      await deliver(legId);
      await t.settle();
      expect(await charged(id)).toEqual(['base 2500']);
      // The invoice comes at the end of the month.
      const open = await t.prisma.charge.count({ where: { shipmentId: id, invoiceId: null } });
      expect(open).toBe(1);
    });

    it('fail loudly when there is no price at all, and can be tried again', async () => {
      const { id, legId } = await booked((await t.createCustomer()).id, {
        priceCents: null,
        currency: NO_CURRENCY,
      });
      await deliver(legId);
      await t.settle({ allowFailures: true });

      expect(await charged(id)).toEqual([]);
      const job = t.jobs.failed.at(-1)!;
      expect(job).toMatchObject({ queue: 'events.billing', error: { code: 'no_rate' } });

      await t.prisma.shipment.update({ where: { id }, data: { priceCents: 2500 } });
      await t.app.get(BillingConsumer).handle(job.data as DomainEvent);
      expect(await charged(id)).toEqual(['base 2500']);
    });

    it('are made once for a shipment that is reopened and delivered again', async () => {
      const { id, legId } = await booked(await customerWithCard(), {
        priceCents: 1125,
        fuelCents: 125,
      });
      await deliver(legId);
      await t.settle();

      await reopen(id);
      await t.prisma.shipment.update({ where: { id }, data: { priceCents: 5000 } });
      await deliver(legId, soon());
      await t.settle();

      const where = { aggregateId: id, type: 'shipment.delivered' };
      expect(await t.prisma.outboxEvent.count({ where })).toBe(2);
      expect(await charged(id)).toEqual(['base 1000', 'fuel 125']);
    });

    it('are made once when two deliveries are handled at the same moment', async () => {
      const { id, legId } = await booked(await customerWithCard(), { priceCents: null });
      await deliver(legId);

      const consumer = t.app.get(BillingConsumer);
      const handle = () =>
        consumer.handle({
          id: String(randomInt(1e12, 2e14)),
          type: 'shipment.delivered',
          aggregate: { type: 'shipment', id },
        } as DomainEvent);
      await Promise.all([handle(), handle(), handle()]);
      expect(await charged(id)).toEqual(['base 1000', 'fuel 125']);

      await t.settle();
      expect(await charged(id)).toEqual(['base 1000', 'fuel 125']);
    });

    it('wait for the next delivery when the shipment was reopened first', async () => {
      const { id, legId } = await booked(await customerWithCard(), {
        priceCents: 1125,
        fuelCents: 125,
      });
      await deliver(legId);
      await reopen(id);
      await t.settle();
      expect(await charged(id)).toEqual([]);

      await deliver(legId, soon());
      await t.settle();
      expect(await charged(id)).toEqual(['base 1000', 'fuel 125']);
    });
  });

  describe('for a cancellation', () => {
    it('are a fee when the customer cancels after the label was bought', async () => {
      const { id: customerId } = await t.createCustomer();
      const customer: Caller = { ...dispatcher, role: 'customer', customerId };
      const cancelled = async (caller: Caller, trackingNumber?: string): Promise<string> => {
        const { id } = await booked(customerId, { trackingNumber });
        await change({ shipmentId: id, to: 'cancelled', reason: 'Not needed' }, caller);
        return id;
      };
      const byCustomer = await cancelled(customer, randomUUID());
      const beforeLabel = await cancelled(customer);
      // We also cancel when the mistake was ours, so nobody pays for that by accident.
      const byUs = await cancelled(dispatcher, randomUUID());
      await t.settle();

      expect(await charged(byCustomer)).toEqual(['cancellation 1500']);
      expect(await charged(beforeLabel)).toEqual([]);
      expect(await charged(byUs)).toEqual([]);
    });

    it('do not come on top of the price of a delivery', async () => {
      const { id, legId } = await booked(await customerWithCard(), {
        priceCents: 1125,
        fuelCents: 125,
        trackingNumber: randomUUID(),
      });
      await deliver(legId);
      await t.settle();
      await reopen(id);
      await change({ shipmentId: id, to: 'cancelled' });
      await t.settle();
      expect(await charged(id)).toEqual(['base 1000', 'fuel 125']);
    });
  });

  describe('for a customer who gets an invoice after each delivery', () => {
    let customerId: string;
    beforeEach(async () => {
      ({ id: customerId } = await t.createCustomer());
      await t.prisma.customer.update({
        where: { id: customerId },
        data: { billingCycle: 'per_delivery' },
      });
    });

    const add = (shipmentId: string, amountCents: number) =>
      t.prisma.charge.create({
        data: {
          customerId,
          shipmentId,
          type: amountCents < 0 ? 'adjustment' : 'accessorial',
          description: 'Something',
          amountCents,
          currency: 'USD',
          incurredAt: new Date(),
        },
      });

    /** What is on each invoice, oldest first. */
    const invoiced = async (): Promise<string[][]> => {
      const rows = await t.prisma.invoice.findMany({
        where: { customerId },
        include: { charges: true },
        orderBy: { issuedAt: 'asc' },
      });
      return rows.map(({ charges }) =>
        charges.map(({ type, amountCents }) => `${type} ${amountCents}`).sort(),
      );
    };

    /** The event of a delivery, as the consumer gets it. */
    const deliveryOf = async (shipmentId: string): Promise<DomainEvent> => {
      const { id } = await t.prisma.outboxEvent.findFirstOrThrow({
        where: { aggregateId: shipmentId, type: 'shipment.delivered' },
      });
      return {
        id: String(id),
        type: 'shipment.delivered',
        aggregate: { type: 'shipment', id: shipmentId },
      } as DomainEvent;
    };

    it('go on an invoice at once, with everything else that is open', async () => {
      const { id, legId } = await booked(customerId, { priceCents: 9999, fuelCents: 999 });
      await add(id, 4500);
      // The clock of the carrier is ahead of ours.
      await deliver(legId, new Date(Date.now() + 10 * 60_000));
      await t.settle();
      const first = ['accessorial 4500', 'base 9000', 'fuel 999'];
      expect(await invoiced()).toEqual([first]);

      // The same event again does nothing, also when there is something new.
      await add(id, 700);
      await t.app.get(BillingConsumer).handle(await deliveryOf(id));
      expect(await invoiced()).toEqual([first]);

      // A second delivery is another event. It costs nothing, but it takes what is new.
      await reopen(id);
      await deliver(legId, new Date(Date.now() + 12 * 60_000));
      await t.settle();
      expect(await invoiced()).toEqual([first, ['accessorial 700']]);
    });

    it('go on one invoice each when two shipments arrive at the same moment', async () => {
      const [first, second] = [await booked(customerId), await booked(customerId)];
      await add(first.id, 700);
      await deliver(first.legId);
      await deliver(second.legId);

      const consumer = t.app.get(BillingConsumer);
      const events = [await deliveryOf(first.id), await deliveryOf(second.id)];
      await Promise.all(events.map((event) => consumer.handle(event)));

      // Whoever comes first takes the older charge, and the other one leaves it alone.
      const invoices = await invoiced();
      expect(invoices).toHaveLength(2);
      expect(invoices).toEqual(
        expect.arrayContaining([['accessorial 700', 'base 2500'], ['base 2500']]),
      );
      await t.settle();
      expect(await invoiced()).toHaveLength(2);
    });

    it('are saved together with the invoice, or not at all', async () => {
      const { id, legId } = await booked(customerId);
      const broken = jest
        .spyOn(t.app.get(InvoicesRepository), 'nextNumber')
        .mockRejectedValue(new Error('No number today'));
      await deliver(legId);
      await t.settle({ allowFailures: true });
      broken.mockRestore();
      expect(await charged(id)).toEqual([]);

      await t.app.get(BillingConsumer).handle(t.jobs.failed.at(-1)!.data as DomainEvent);
      expect(await charged(id)).toEqual(['base 2500']);
      expect(await invoiced()).toEqual([['base 2500']]);
    });

    it('wait for the next invoice when the credits are larger', async () => {
      const { id, legId } = await booked(customerId);
      await add(id, -4000);
      await deliver(legId);
      await t.settle();
      expect(await charged(id)).toEqual(['adjustment -4000', 'base 2500']);
      expect(await invoiced()).toEqual([]);
    });

    it('wait for the next invoice after a cancellation', async () => {
      const { id } = await booked(customerId, { trackingNumber: randomUUID() });
      const customer: Caller = { ...dispatcher, role: 'customer', customerId };
      await change({ shipmentId: id, to: 'cancelled', reason: 'Not needed' }, customer);
      await t.settle();
      expect(await charged(id)).toEqual(['cancellation 1500']);
      expect(await invoiced()).toEqual([]);
    });
  });

  describe('by billing staff', () => {
    let billing: TestClient;
    beforeAll(async () => {
      billing = await t.as('billing');
    });

    const add = (client: TestClient, shipmentId: string, body: object) =>
      client.post(`/api/billing/shipments/${shipmentId}/charges`, body);
    const liftgate: AddChargeInput = {
      type: 'accessorial',
      description: 'Liftgate at delivery',
      amountCents: 4500,
    };
    const credit: AddChargeInput = {
      type: 'adjustment',
      description: 'Delivered a day late',
      amountCents: -1000,
    };

    it('add extras and credits, with an audit row for each', async () => {
      const { id: customerId } = await t.createCustomer();
      const { id: shipmentId } = await booked(customerId);
      const extra: ChargeView = (await add(billing, shipmentId, liftgate).expect(201)).body;
      expect(extra).toMatchObject({ ...liftgate, customerId, shipmentId, currency: 'USD' });
      const correction: ChargeView = (await add(billing, shipmentId, credit).expect(201)).body;
      // The same extra again is allowed: a second visit costs a second time.
      await add(billing, shipmentId, liftgate).expect(201);

      expect(await charged(shipmentId)).toEqual([
        'accessorial 4500',
        'accessorial 4500',
        'adjustment -1000',
      ]);
      const audit = await t.prisma.auditLog.findMany({
        where: { entityType: 'charge', entityId: correction.id },
      });
      expect(audit).toMatchObject([
        {
          action: 'charge.added',
          actorId: billing.userId,
          customerId,
          details: { ...credit, shipmentId, currency: 'USD' },
        },
      ]);
    });

    it('cannot add an amount or a type that makes no sense', async () => {
      const { id } = await booked((await t.createCustomer()).id);
      const wrong: object[] = [
        { ...liftgate, amountCents: -4500 },
        { ...liftgate, amountCents: 0 },
        { ...liftgate, amountCents: 45.5 },
        { ...credit, amountCents: 0 },
        { ...liftgate, type: 'base' },
        { ...liftgate, description: ' ' },
      ];
      for (const body of wrong) await add(billing, id, body).expect(422);
      await add(billing, randomUUID(), liftgate).expect(404);
      await add(billing, 'not-an-id', liftgate).expect(404);
      expect(await charged(id)).toEqual([]);
    });

    it('list the charges of a customer or a shipment, latest first', async () => {
      const [ours, theirs] = [await t.createCustomer(), await t.createCustomer()];
      const [first, second] = [await booked(ours.id), await booked(ours.id)];
      const other = await booked(theirs.id);
      const ids: string[] = [];
      for (const { id } of [first, second, first]) {
        ids.unshift((await add(billing, id, liftgate).expect(201)).body.id);
      }
      await add(billing, other.id, credit).expect(201);

      const list = async (query: string) =>
        (await billing.get(`/api/billing/charges?${query}`).expect(200)).body;
      const page = await list(`customerId=${ours.id}&pageSize=2`);
      const rest = await list(`customerId=${ours.id}&pageSize=2&page=2`);
      expect(page).toMatchObject({ page: 1, pageSize: 2, total: 3 });
      expect([...page.items, ...rest.items].map((item: ChargeView) => item.id)).toEqual(ids);
      expect((await list(`shipmentId=${second.id}`)).total).toBe(1);
      expect((await list(`customerId=${ours.id}&type=adjustment`)).total).toBe(0);
      expect((await list(`customerId=${ours.id}&shipmentId=${other.id}`)).total).toBe(0);

      await billing.get('/api/billing/charges').expect(422);
      await billing.get(`/api/billing/charges?customerId=${ours.id}&pageSize=101`).expect(422);
    });

    it('are the only ones who can, next to admins', async () => {
      const { id: customerId } = await t.createCustomer();
      const { id } = await booked(customerId);
      for (const client of [await t.as('customer', customerId), await t.as('dispatcher')]) {
        await client.get(`/api/billing/charges?shipmentId=${id}`).expect(403);
        await add(client, id, credit).expect(403);
      }
      await add(await t.as('admin'), id, credit).expect(201);
    });
  });
});
