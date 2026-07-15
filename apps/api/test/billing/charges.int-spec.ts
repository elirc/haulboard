import type { DomainEvent } from '@haulboard/contracts';
import { randomInt, randomUUID } from 'node:crypto';
import { BillingConsumer } from '../../src/modules/billing/billing.consumer';
import {
  ShipmentStatusService,
  type ShipmentTransition,
} from '../../src/modules/shipments/shipment-status.service';
import { systemContext, type Caller } from '../../src/platform/auth/auth-context';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { createTestApp, type TestApp } from '../support/app';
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
    }: { priceCents?: number | null; currency?: string; trackingNumber?: string } = {},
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
  const change = (request: ShipmentTransition) =>
    t.app.get(PrismaService).transaction((tx) => status.transition(tx, dispatcher, request));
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
      // Delivered in June, so it goes on the June invoice, whenever we heard about it.
      expect(base).toMatchObject({
        customerId,
        currency: 'USD',
        description: 'Transport, standard',
        incurredAt: deliveredAt,
      });
    });

    it('add up to the price that was agreed, whatever the rate card says now', async () => {
      const { id, legId } = await booked(await customerWithCard(), { priceCents: 9999 });
      await deliver(legId);
      await t.settle();
      expect(await charged(id)).toEqual(['base 8888', 'fuel 1111']);
    });

    it('are the agreed price as a whole when there is no rate card for it', async () => {
      const { id, legId } = await booked((await t.createCustomer()).id, {
        priceCents: 2500,
        currency: NO_CURRENCY,
      });
      await deliver(legId);
      await t.settle();
      expect(await charged(id)).toEqual(['base 2500']);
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
      const { id, legId } = await booked(await customerWithCard(), { priceCents: 1125 });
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
      const { id, legId } = await booked(await customerWithCard(), { priceCents: 1125 });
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
    it('are a fee after the label was bought, and nothing before', async () => {
      const { id: customerId } = await t.createCustomer();
      const withLabel = await booked(customerId, { trackingNumber: randomUUID() });
      const without = await booked(customerId);
      for (const { id } of [withLabel, without]) {
        await change({ shipmentId: id, to: 'cancelled', reason: 'Not needed' });
      }
      await t.settle();

      expect(await charged(withLabel.id)).toEqual(['cancellation 1500']);
      expect(await charged(without.id)).toEqual([]);
    });

    it('do not come on top of the price of a delivery', async () => {
      const { id, legId } = await booked(await customerWithCard(), {
        priceCents: 1125,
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
});
