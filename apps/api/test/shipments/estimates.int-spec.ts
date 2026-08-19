import type { ShipmentStatus } from '@haulboard/contracts';
import { ShipmentStatusService } from '../../src/modules/shipments/shipment-status.service';
import { systemContext } from '../../src/platform/auth/auth-context';
import { createTestApp, type TestApp } from '../support/app';
import { address, bookedShipment } from '../support/shipments';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const system = systemContext('test');

describe('estimated dates', () => {
  let t: TestApp;
  let customerId: string;

  beforeAll(async () => {
    t = await createTestApp();
    customerId = (await t.createCustomer()).id;
  });
  afterAll(async () => {
    // Other files expect shipments without an estimate.
    await t.prisma.laneDuration.deleteMany();
    await t.close();
  });

  const from = (region: string) => ({ ...address(), region });
  const count = async () => {
    await t.jobs.tick('delivery-estimates');
    await t.jobs.drain();
    expect(t.jobs.failed).toEqual([]);
  };
  const medians = (region: string) =>
    t.prisma.laneDuration.findMany({
      where: { origin: `US-${region}` },
      orderBy: { status: 'asc' },
      select: { status: true, minutes: true, shipments: true },
    });

  /** A finished shipment. `steps` says how many minutes before the delivery each one began. */
  async function delivered(
    region: string,
    steps: Record<string, number>,
    { daysAgo = 1, reopened = false } = {},
  ) {
    const deliveredAt = new Date(Date.now() - daysAgo * DAY_MS);
    const history = Object.entries(steps).map(([status, minutes]) => ({
      toStatus: status as ShipmentStatus,
      source: 'carrier:pronghorn',
      occurredAt: new Date(deliveredAt.getTime() - minutes * MINUTE_MS),
    }));
    const last = { toStatus: 'delivered', source: 'driver', occurredAt: deliveredAt } as const;
    const again = [{ ...last, fromStatus: 'delivered', toStatus: 'exception' } as const, last];
    await t.prisma.shipment.create({
      data: {
        customerId,
        origin: from(region),
        destination: address(),
        status: 'delivered',
        statusOccurredAt: deliveredAt,
        deliveredAt,
        createdAt: deliveredAt,
        history: { create: [...history, last, ...(reopened ? again : [])] },
      },
    });
  }

  /** Books a shipment. The answer reports its next status, and returns the new estimate. */
  async function onTheWay(region: string) {
    const { id, legIds } = await bookedShipment(t, customerId);
    // All other tests book on one lane, which can have a median by now. So choose the lane first.
    await t.prisma.shipment.update({
      where: { id },
      data: { origin: from(region), destination: address() },
    });
    const customer = await t.as('customer', customerId);

    /** All times are minutes since yesterday, because reports arrive late. */
    const start = Date.now() - DAY_MS;
    return async (status: ShipmentStatus, minutes: number): Promise<number | null> => {
      await t.prisma.$transaction((tx) =>
        t.app.get(ShipmentStatusService).recordLegStatus(tx, system, {
          legId: legIds[0]!,
          status,
          source: 'carrier:pronghorn',
          occurredAt: new Date(start + minutes * MINUTE_MS),
        }),
      );
      const { body } = await customer.get(`/api/shipments/${id}`).expect(200);
      expect(body.status).toBe(status);
      return body.estimatedAt && (Date.parse(body.estimatedAt) - start) / MINUTE_MS;
    };
  }

  it('take the median of a lane, from at least five shipments', async () => {
    for (const minutes of [60, 90, 120, 180, 6000]) {
      await delivered('Q1', { in_transit: minutes });
    }
    // Four are too few, and none of these counts for a step that its carrier skipped.
    for (const minutes of [10, 20, 30, 40]) {
      await delivered('Q1', { out_for_delivery: minutes });
    }
    await delivered('Q1', { in_transit: 1, out_for_delivery: 1 }, { reopened: true });
    await delivered('Q1', { in_transit: 1, out_for_delivery: 1 }, { daysAgo: 91 });

    await count();
    expect(await medians('Q1')).toEqual([{ status: 'in_transit', minutes: 120, shipments: 5 }]);
  });

  it('are counted again every time, and forget a lane that has gone quiet', async () => {
    for (let i = 0; i < 5; i++) await delivered('Q2', { booked: 100 });
    await count();
    for (let i = 0; i < 6; i++) await delivered('Q2', { booked: 300 });
    await count();
    expect(await medians('Q2')).toEqual([{ status: 'booked', minutes: 300, shipments: 11 }]);

    await t.prisma.shipment.updateMany({
      where: { origin: { path: ['region'], equals: 'Q2' } },
      data: { createdAt: new Date(Date.now() - 91 * DAY_MS) },
    });
    await count();
    expect(await medians('Q2')).toEqual([]);
  });

  it('follow the status, counted from when it began and not from when we heard', async () => {
    for (let i = 0; i < 5; i++) {
      await delivered('Q3', { picked_up: 600, in_transit: 480, out_for_delivery: 120 });
    }
    await count();
    // The region of a new address can be typed in small letters.
    const report = await onTheWay('q3');

    expect(await report('picked_up', 0)).toBe(600);
    expect(await report('in_transit', 60)).toBe(60 + 480);
    expect(await report('exception', 90)).toBeNull();
    expect(await report('out_for_delivery', 200)).toBe(200 + 120);
    expect(await report('delivered', 250)).toBeNull();
  });

  it('are missing after a failed attempt, until the goods are out for delivery again', async () => {
    for (let i = 0; i < 5; i++) await delivered('Q5', { in_transit: 480, out_for_delivery: 120 });
    await count();
    const report = await onTheWay('Q5');

    expect(await report('in_transit', 0)).toBe(480);
    expect(await report('out_for_delivery', 400)).toBe(400 + 120);
    expect(await report('exception', 450)).toBeNull();
    expect(await report('in_transit', 460)).toBeNull();
    expect(await report('out_for_delivery', 800)).toBe(800 + 120);
    // Some carriers do not report the problem, only that the goods are back.
    expect(await report('in_transit', 850)).toBeNull();
  });

  it('are missing on a lane without history', async () => {
    const report = await onTheWay('Q4');
    expect(await report('in_transit', 0)).toBeNull();
  });
});
