import type { ShipmentStatus } from '@haulboard/contracts';
import { randomUUID } from 'node:crypto';
import type { ReportSource } from '../../src/modules/shipments/leg-rules';
import {
  ShipmentStatusService,
  type ShipmentTransition,
} from '../../src/modules/shipments/shipment-status.service';
import { addressOf } from '../../src/modules/shipments/shipment-views';
import { systemContext, type Caller } from '../../src/platform/auth/auth-context';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { createTestApp, type TestApp } from '../support/app';
import { bookedShipment, shipmentBody } from '../support/shipments';

describe('ShipmentStatusService', () => {
  let t: TestApp;
  let prisma: PrismaService;
  let service: ShipmentStatusService;
  let customerId: string;

  const system = systemContext('test');
  const dispatcher: Caller = {
    kind: 'user',
    actorId: randomUUID(),
    role: 'dispatcher',
    customerId: null,
  };

  beforeAll(async () => {
    t = await createTestApp();
    prisma = t.app.get(PrismaService);
    service = t.app.get(ShipmentStatusService);
    customerId = (await t.createCustomer()).id;
  });
  afterAll(() => t.close());

  const transition = (caller: Caller, request: ShipmentTransition) =>
    prisma.transaction((tx) => service.transition(tx, caller, request));

  /** Minutes count from here, so the same number is the same moment. */
  const start = Date.now();
  const report = (
    legId: string,
    status: ShipmentStatus,
    minutes: number,
    source: ReportSource = 'carrier:pronghorn',
  ) =>
    prisma.transaction((tx) =>
      service.recordLegStatus(tx, system, {
        legId,
        status,
        source,
        occurredAt: new Date(start + minutes * 60_000),
      }),
    );

  const load = (id: string) =>
    t.prisma.shipment.findUniqueOrThrow({
      where: { id },
      include: { legs: { orderBy: { sequence: 'asc' } }, history: { orderBy: { id: 'asc' } } },
    });

  const eventTypes = async (id: string) => {
    const events = await t.prisma.outboxEvent.findMany({
      where: { aggregateId: id },
      orderBy: { id: 'asc' },
    });
    return events.map((event) => event.type);
  };

  it('moves the shipment and its leg, with a history row and both events', async () => {
    const { id, legIds } = await bookedShipment(t, customerId);
    const occurredAt = new Date(Date.now() + 60_000);
    await prisma.transaction((tx) =>
      service.recordLegStatus(tx, system, {
        legId: legIds[0]!,
        status: 'delivered',
        source: 'carrier:pronghorn',
        occurredAt,
      }),
    );

    const shipment = await load(id);
    expect(shipment).toMatchObject({
      status: 'delivered',
      statusOccurredAt: occurredAt,
      deliveredAt: occurredAt,
    });
    expect(shipment.bookedAt).not.toBeNull();
    expect(shipment.legs[0]).toMatchObject({ status: 'delivered', statusOccurredAt: occurredAt });
    expect(shipment.history.at(-1)).toMatchObject({
      fromStatus: 'booked',
      toStatus: 'delivered',
      source: 'carrier:pronghorn',
      occurredAt,
    });
    expect(await eventTypes(id)).toEqual([
      'shipment.status_changed',
      'shipment.booked',
      'shipment.status_changed',
      'shipment.delivered',
    ]);
  });

  it('writes nothing when the transaction rolls back', async () => {
    const { id } = await bookedShipment(t, customerId);
    const before = await eventTypes(id);
    await expect(
      prisma.transaction(async (tx) => {
        await service.transition(tx, system, { shipmentId: id, to: 'cancelled' });
        throw new Error('something else failed');
      }),
    ).rejects.toThrow('something else failed');

    expect((await load(id)).status).toBe('booked');
    expect(await eventTypes(id)).toEqual(before);
  });

  it('ignores a repeated report and one that arrives late', async () => {
    const { id, legIds } = await bookedShipment(t, customerId);
    const leg = legIds[0]!;
    await report(leg, 'in_transit', 5);
    const before = await eventTypes(id);

    expect(await report(leg, 'exception', 4)).toEqual({
      decision: 'ignore',
      shipmentStatus: 'in_transit',
    });
    expect((await report(leg, 'in_transit', 5)).decision).toBe('ignore');
    expect(await eventTypes(id)).toEqual(before);
  });

  it('remembers the time of a repeated status, so that an older problem stays old', async () => {
    const { id, legIds } = await bookedShipment(t, customerId);
    const leg = legIds[0]!;
    await report(leg, 'in_transit', 2);
    expect((await report(leg, 'in_transit', 10)).decision).toBe('confirm');
    expect((await report(leg, 'exception', 6)).decision).toBe('ignore');
    expect((await load(id)).history).toHaveLength(2);
  });

  it('does not deliver the shipment when the first of two legs is delivered', async () => {
    const { id, legIds } = await bookedShipment(t, customerId, ['tidewater', 'own_fleet']);
    const [first, last] = legIds as [string, string];
    const statuses: ShipmentStatus[] = [];
    const step = async (...args: Parameters<typeof report>) =>
      statuses.push((await report(...args)).shipmentStatus);

    await step(first, 'picked_up', 1, 'carrier:tidewater');
    await step(first, 'delivered', 2, 'carrier:tidewater');
    await step(last, 'picked_up', 3, 'driver');
    await step(last, 'out_for_delivery', 4, 'driver');
    await step(last, 'delivered', 5, 'driver');

    expect(statuses).toEqual([
      'picked_up',
      'in_transit',
      'in_transit',
      'out_for_delivery',
      'delivered',
    ]);
    const types = await eventTypes(id);
    expect(types.filter((type) => type === 'shipment.delivered')).toHaveLength(1);
  });

  it('lets a pickup clear the exception of a failed label', async () => {
    const { id, legIds } = await bookedShipment(t, customerId);
    await report(legIds[0]!, 'exception', 0, 'system');
    expect((await load(id)).status).toBe('exception');
    await report(legIds[0]!, 'picked_up', 5);
    expect((await load(id)).status).toBe('picked_up');
  });

  it('lets a dispatcher reopen a delivered shipment, and audits it', async () => {
    const { id, legIds } = await bookedShipment(t, customerId);
    await report(legIds[0]!, 'delivered', 0);
    const reopen = { shipmentId: id, to: 'exception', reason: 'Wrong address' } as const;

    await expect(transition(system, reopen)).rejects.toMatchObject({ code: 'invalid_transition' });
    await transition(dispatcher, reopen);

    const shipment = await load(id);
    expect(shipment).toMatchObject({ status: 'exception', deliveredAt: null });
    expect(shipment.legs[0]!.status).toBe('exception');
    // The delivery is a report and no decision, so it is only in the history.
    const audit = await t.prisma.auditLog.findMany({
      where: { entityId: id },
      orderBy: { id: 'asc' },
    });
    expect(audit).toMatchObject([
      { action: 'shipment.booked', actorType: 'system', actorId: 'test' },
      {
        action: 'shipment.reopened',
        actorType: 'user',
        actorId: dispatcher.actorId,
        customerId,
        details: { reference: shipment.reference, from: 'delivered', reason: 'Wrong address' },
      },
    ]);
  });

  it('keeps a shipment reopened when the old delivery is reported again', async () => {
    const { id, legIds } = await bookedShipment(t, customerId);
    const leg = legIds[0]!;
    await report(leg, 'delivered', 0);
    await transition(dispatcher, { shipmentId: id, to: 'exception', reason: 'Wrong address' });

    expect(await report(leg, 'delivered', 0)).toEqual({
      decision: 'ignore',
      shipmentStatus: 'exception',
    });
    const deliveries = async () => {
      const events = await t.prisma.outboxEvent.findMany({
        where: { aggregateId: id, type: 'shipment.delivered' },
        orderBy: { id: 'asc' },
      });
      return events.map(({ payload }) => payload);
    };
    expect(await deliveries()).toMatchObject([{ deliveredBefore: false }]);

    // The second attempt is a new delivery, and the event says so.
    expect((await report(leg, 'delivered', 10)).shipmentStatus).toBe('delivered');
    expect(await deliveries()).toMatchObject([
      { deliveredBefore: false },
      { deliveredBefore: true },
    ]);
  });

  it('puts a problem between two legs on the leg that should go next', async () => {
    const { id, legIds } = await bookedShipment(t, customerId, ['tidewater', 'own_fleet']);
    const legStatuses = async () => (await load(id)).legs.map(({ status }) => status);
    await report(legIds[0]!, 'delivered', 0, 'carrier:tidewater');
    await transition(dispatcher, { shipmentId: id, to: 'exception', reason: 'Pallet is damaged' });
    expect(await legStatuses()).toEqual(['delivered', 'exception']);

    // The first leg repeats itself, and nobody has looked at the pallet yet.
    await report(legIds[0]!, 'delivered', 5, 'carrier:tidewater');
    expect((await load(id)).status).toBe('exception');

    await transition(dispatcher, { shipmentId: id, to: 'cancelled' });
    expect(await legStatuses()).toEqual(['delivered', 'cancelled']);
  });

  it('cancels the open legs too, and then ignores the carrier', async () => {
    const { id, legIds } = await bookedShipment(t, customerId, ['pronghorn', 'kestrel']);
    await transition(dispatcher, { shipmentId: id, to: 'cancelled', reason: 'Not needed' });
    expect((await load(id)).legs.map((leg) => leg.status)).toEqual(['cancelled', 'cancelled']);
    expect(await report(legIds[0]!, 'picked_up', 5)).toEqual({
      decision: 'ignore',
      shipmentStatus: 'cancelled',
    });
  });

  it('lets one of two simultaneous changes win', async () => {
    const { id, legIds } = await bookedShipment(t, customerId);
    const [pickup, cancel] = await Promise.allSettled([
      report(legIds[0]!, 'picked_up', 1),
      transition(dispatcher, { shipmentId: id, to: 'cancelled' }),
    ]);

    // Whoever locks first decides. The other sees the new status, not the old one.
    const shipment = await load(id);
    expect(pickup.status).toBe('fulfilled');
    expect(shipment.status).toBe(cancel.status === 'fulfilled' ? 'cancelled' : 'picked_up');
    expect(shipment.history).toHaveLength(2);
  });

  it('does not deadlock when two transactions first store a tracking event', async () => {
    const { id, legIds } = await bookedShipment(t, customerId);
    let arrived = 0;
    let open: () => void;
    const bothInserted = new Promise<void>((resolve) => (open = resolve));

    const receive = (status: 'picked_up' | 'in_transit', minutes: number) =>
      prisma.transaction(async (tx) => {
        const occurredAt = new Date(Date.now() + minutes * 60_000);
        await tx.trackingEvent.create({
          data: {
            shipmentId: id,
            legId: legIds[0],
            carrierId: 'pronghorn',
            eventKey: randomUUID(),
            code: status,
            status,
            occurredAt,
          },
        });
        if (++arrived === 2) open();
        await bothInserted;
        await service.recordLegStatus(tx, system, {
          legId: legIds[0]!,
          status,
          source: 'carrier:pronghorn',
          occurredAt,
        });
      });

    await Promise.all([receive('picked_up', 1), receive('in_transit', 2)]);
    expect((await load(id)).status).toBe('in_transit');
  });

  describe('assertCanLeave', () => {
    const check = (id: string) =>
      prisma.transaction((tx) => service.assertCanLeave(tx, dispatcher, id));
    const buyLabel = (legId: string) =>
      t.prisma.shipmentLeg.update({
        where: { id: legId },
        data: { trackingNumber: `TEST-${randomUUID()}` },
      });

    it('waits for the label of the leg that goes first, and only for that one', async () => {
      const { id, legIds } = await bookedShipment(t, customerId, ['pronghorn', 'tidewater']);
      await expect(check(id)).rejects.toMatchObject({ status: 409, code: 'label_not_ready' });
      await buyLabel(legIds[0]!);
      await expect(check(id)).resolves.toBeUndefined();
    });

    it('does not stop goods that are gone already, also when they have a problem', async () => {
      const { id, legIds } = await bookedShipment(t, customerId);
      await report(legIds[0]!, 'picked_up', 1);
      await expect(check(id)).resolves.toBeUndefined();
      await report(legIds[0]!, 'exception', 2);
      await expect(check(id)).resolves.toBeUndefined();
    });

    it('stops goods for a shipment that is not booked, cancelled or has a problem', async () => {
      const { origin, destination } = shipmentBody();
      const { id: created } = await t.prisma.shipment.create({
        data: { customerId, origin, destination },
      });
      const { id: cancelled } = await bookedShipment(t, customerId);
      await transition(dispatcher, { shipmentId: cancelled, to: 'cancelled' });
      const { id: onHold } = await bookedShipment(t, customerId);
      await transition(dispatcher, { shipmentId: onHold, to: 'exception', reason: 'No label' });

      for (const id of [created, cancelled, onHold]) {
        await expect(check(id)).rejects.toMatchObject({ status: 409, code: 'cannot_leave' });
      }
      await expect(check(randomUUID())).rejects.toMatchObject({ status: 404 });
    });

    it('stops goods when a later leg has the problem, because nobody could solve it then', async () => {
      const { id, legIds } = await bookedShipment(t, customerId, ['pronghorn', 'tidewater']);
      await report(legIds[1]!, 'exception', 1, 'system');
      await expect(check(id)).rejects.toMatchObject({ code: 'cannot_leave' });
    });

    it('lets goods go after the legs were replaced, although the status has not changed', async () => {
      const { id } = await bookedShipment(t, customerId);
      await transition(dispatcher, { shipmentId: id, to: 'exception', reason: 'No label' });
      const { origin, destination } = await load(id);
      const van = {
        carrierId: 'own_fleet',
        carrierService: null,
        origin: addressOf(origin),
        destination: addressOf(destination),
      };
      await prisma.transaction((tx) => service.replaceLegs(tx, dispatcher, id, [van]));
      expect((await load(id)).status).toBe('exception');
      await expect(check(id)).resolves.toBeUndefined();
    });

    it('makes a cancellation wait until the goods have left', async () => {
      const { id, legIds } = await bookedShipment(t, customerId);
      await buyLabel(legIds[0]!);
      const order: string[] = [];
      let cancelling: Promise<unknown> = Promise.resolve();
      await prisma.transaction(async (tx) => {
        await service.assertCanLeave(tx, dispatcher, id);
        cancelling = transition(dispatcher, { shipmentId: id, to: 'cancelled' }).then(() =>
          order.push('cancelled'),
        );
        await new Promise((resolve) => setTimeout(resolve, 200));
        order.push('left');
      });
      await cancelling;
      expect(order).toEqual(['left', 'cancelled']);
    });
  });
});
