import type { ReplaceLegsRequest, ShipmentDetail, ShipmentStatus } from '@haulboard/contracts';
import { randomUUID } from 'node:crypto';
import type { ReportSource } from '../../src/modules/shipments/leg-rules';
import { ShipmentStatusService } from '../../src/modules/shipments/shipment-status.service';
import { systemContext } from '../../src/platform/auth/auth-context';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { createTestApp, type TestApp, type TestClient } from '../support/app';
import { address, bookedShipment, shipmentBody } from '../support/shipments';

const dock = {
  ...address('Haulboard Omaha'),
  city: 'Omaha',
  region: 'NE',
  postalCode: '68102',
};
/** Freight to Omaha, and our own van from there. */
const viaOmaha: ReplaceLegsRequest = {
  legs: [
    { carrierId: 'tidewater', carrierService: 'LTL-STD', handOver: dock },
    { carrierId: 'own_fleet' },
  ],
};
const byVan: ReplaceLegsRequest = { legs: [{ carrierId: 'own_fleet' }] };

describe('replacing the legs of a shipment', () => {
  let t: TestApp;
  let customerId: string;
  let dispatcher: TestClient;

  beforeAll(async () => {
    t = await createTestApp();
    ({ id: customerId } = await t.createCustomer());
    dispatcher = await t.as('dispatcher');
  });
  afterAll(() => t.close());

  const replace = (id: string, body: object = byVan, client = dispatcher) =>
    client.put(`/api/shipments/${id}/legs`, body);
  const report = (
    legId: string,
    status: ShipmentStatus,
    source: ReportSource = 'carrier:pronghorn',
    occurredAt = new Date(),
  ) =>
    t.app.get(PrismaService).transaction((tx) =>
      t.app.get(ShipmentStatusService).recordLegStatus(tx, systemContext('test'), {
        legId,
        status,
        source,
        occurredAt,
        reason: 'Something went wrong',
      }),
    );
  const legsInTable = (shipmentId: string) =>
    t.prisma.shipmentLeg.findMany({ where: { shipmentId }, orderBy: { sequence: 'asc' } });

  it('splits a shipment between a carrier and our own fleet', async () => {
    const { id, reference, legIds } = await bookedShipment(t, customerId);
    const { body } = await replace(id, viaOmaha).expect(200);
    const shipment: ShipmentDetail = body;
    const { origin, destination } = shipmentBody();
    expect(shipment).toMatchObject({ status: 'booked', priceCents: 2500 });
    expect(shipment.legs).toMatchObject([
      {
        sequence: 1,
        carrier: { id: 'tidewater' },
        carrierService: 'LTL-STD',
        status: 'booked',
        origin,
        destination: dock,
      },
      {
        sequence: 2,
        carrier: { id: 'own_fleet' },
        carrierService: null,
        status: 'booked',
        origin: dock,
        destination,
      },
    ]);

    // The old one stays, because Pronghorn knows it as number 1.
    const [old, ...rest] = await legsInTable(id);
    expect(old).toMatchObject({ id: legIds[0], sequence: 1, status: 'cancelled' });
    expect(old!.replacedAt).not.toBeNull();
    expect(rest).toMatchObject([
      { sequence: 2, replacedAt: null },
      { sequence: 3, replacedAt: null },
    ]);

    const event = await t.prisma.outboxEvent.findFirstOrThrow({
      where: { aggregateId: id, type: 'shipment.legs_changed' },
    });
    expect(event).toMatchObject({
      customerId,
      payload: { reference, legIds: shipment.legs.map((leg) => leg.id) },
    });
    const audit = await t.prisma.auditLog.findFirstOrThrow({
      where: { entityId: id, action: 'shipment.legs_replaced' },
    });
    expect(audit).toMatchObject({
      actorId: dispatcher.userId,
      customerId,
      details: { reference, carriers: ['tidewater', 'own_fleet'] },
    });
  });

  it('lets the shipment follow the new legs, and not the old one', async () => {
    const { id, legIds } = await bookedShipment(t, customerId);
    const { body } = await replace(id, viaOmaha).expect(200);
    const [first, second] = (body as ShipmentDetail).legs;

    expect(await report(legIds[0]!, 'picked_up')).toMatchObject({ decision: 'ignore' });
    expect(await report(first!.id, 'picked_up')).toMatchObject({ shipmentStatus: 'picked_up' });
    expect(await report(first!.id, 'delivered')).toMatchObject({ shipmentStatus: 'in_transit' });
    expect(await report(second!.id, 'delivered')).toMatchObject({ shipmentStatus: 'delivered' });
  });

  it('solves an exception from before the pickup, which stays until that pickup', async () => {
    const { id, legIds } = await bookedShipment(t, customerId);
    await report(legIds[0]!, 'exception', 'system');
    const { body } = await replace(id).expect(200);
    const shipment: ShipmentDetail = body;
    expect(shipment.status).toBe('exception');
    expect(shipment.legs).toMatchObject([{ status: 'booked' }]);
    expect(await report(shipment.legs[0]!.id, 'picked_up')).toMatchObject({
      decision: 'change',
      shipmentStatus: 'picked_up',
    });
  });

  it('is refused before the booking, after the pickup and after a cancellation', async () => {
    const { body: created } = await dispatcher
      .post('/api/shipments', shipmentBody({ customerId }))
      .expect(201);
    const moving = await bookedShipment(t, customerId);
    await report(moving.legIds[0]!, 'picked_up');
    const damaged = await bookedShipment(t, customerId);
    await report(damaged.legIds[0]!, 'in_transit');
    await report(damaged.legIds[0]!, 'exception');
    const cancelled = await bookedShipment(t, customerId);
    await dispatcher.post(`/api/shipments/${cancelled.id}/cancel`).expect(200);

    for (const { id } of [created, moving, damaged, cancelled]) {
      const before = await legsInTable(id);
      const { body } = await replace(id).expect(409);
      expect(body.error.code).toBe('legs_fixed');
      expect(await legsInTable(id)).toEqual(before);
    }
  });

  describe('is refused when the carrier has the goods, whatever the status says', () => {
    const refused = async (id: string) => {
      const { body } = await replace(id).expect(409);
      expect(body.error.code).toBe('legs_fixed');
    };

    it('after a problem that came without a pickup scan', async () => {
      const { id, legIds } = await bookedShipment(t, customerId);
      await report(legIds[0]!, 'exception');
      await refused(id);
    });

    it('after a pickup scan that was too late to change the status', async () => {
      const { id, legIds } = await bookedShipment(t, customerId);
      const pickedUpAt = new Date(Date.now() - 60_000);
      await report(legIds[0]!, 'exception', 'system');
      expect(await report(legIds[0]!, 'picked_up', undefined, pickedUpAt)).toMatchObject({
        decision: 'ignore',
        shipmentStatus: 'exception',
      });
      await refused(id);
    });

    it('after a problem with a new leg, while the first problem is still shown', async () => {
      const { id, legIds } = await bookedShipment(t, customerId);
      await report(legIds[0]!, 'exception', 'system');
      const { body } = await replace(id).expect(200);
      await report((body as ShipmentDetail).legs[0]!.id, 'exception');
      await refused(id);
    });
  });

  it('checks the carriers and their services', async () => {
    const { id } = await bookedShipment(t, customerId);
    const legs = (...list: object[]) => ({ legs: list });
    await replace(id, legs({ carrierId: 'pigeon' })).expect(422);
    await replace(id, legs({ carrierId: 'own_fleet', carrierService: 'VAN' })).expect(422);
    const { body } = await replace(id, legs({ carrierId: 'kestrel' })).expect(422);
    expect(body.error.details).toMatchObject([{ path: 'legs.0.carrierService' }]);

    const carrierId = `test_${randomUUID()}`;
    await t.prisma.carrier.create({ data: { id: carrierId, name: 'Old Post', active: false } });
    const { body: refused } = await replace(id, legs({ carrierId })).expect(409);
    expect(refused.error).toMatchObject({ code: 'carrier_not_active', details: { carrierId } });
    await t.prisma.carrier.delete({ where: { id: carrierId } });
  });

  it('is for dispatchers only', async () => {
    const { id } = await bookedShipment(t, customerId);
    for (const client of [await t.as('customer', customerId), await t.as('warehouse')]) {
      await replace(id, byVan, client).expect(403);
    }
    await replace(randomUUID()).expect(404);
  });
});
