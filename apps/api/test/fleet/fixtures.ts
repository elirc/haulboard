import type { RouteDetail, StopKind } from '@haulboard/contracts';
import { dayIn } from '../../src/modules/fleet/days';
import type { TestApp, TestClient } from '../support/app';
import { bookedShipment } from '../support/shipments';
import { createWarehouse, uniqueCode } from '../warehouses/fixtures';

/** The test warehouses are in Chicago. */
export const today = (): string => dayIn('America/Chicago', new Date());

export async function createVehicle(t: TestApp): Promise<{ id: string; code: string }> {
  const code = uniqueCode('VAN');
  return t.prisma.vehicle.create({ data: { code, licensePlate: code.slice(-8) } });
}

export async function createDriver(
  t: TestApp,
): Promise<{ id: string; userId: string; client: TestClient }> {
  const client = await t.as('driver');
  const driver = await t.prisma.driver.create({
    data: { userId: client.userId, phone: '+1 312 555 0100' },
  });
  return { id: driver.id, userId: client.userId, client };
}

/** A booked shipment that our own fleet moves. */
export async function ownFleetLeg(
  t: TestApp,
  customerId: string,
): Promise<{ legId: string; shipmentId: string; reference: string }> {
  const { id, reference, legIds } = await bookedShipment(t, customerId, ['own_fleet']);
  return { legId: legIds[0]!, shipmentId: id, reference };
}

export async function createRoute(
  t: TestApp,
  dispatcher: TestClient,
  { day = today(), legIds = [] }: { day?: string; legIds?: string[] } = {},
): Promise<RouteDetail> {
  const warehouse = await createWarehouse(t);
  const input = { day, warehouseId: warehouse.id, name: 'North' };
  const { body } = await dispatcher.post('/api/routes', input).expect(201);
  if (legIds.length === 0) return body;
  return putStops(dispatcher, body, deliveries(...legIds));
}

export const deliveries = (...legIds: string[]) =>
  legIds.map((legId): { legId: string; kind: StopKind } => ({ legId, kind: 'delivery' }));

export async function putStops(
  dispatcher: TestClient,
  { id, version }: RouteDetail,
  stops: { legId: string; kind: StopKind }[],
): Promise<RouteDetail> {
  const { body } = await dispatcher.put(`/api/routes/${id}/stops`, { version, stops }).expect(200);
  return body;
}

export async function putAssignment(
  dispatcher: TestClient,
  { id, version }: RouteDetail,
  assignment: { driverId: string; vehicleId: string } | null,
): Promise<RouteDetail> {
  const { body } = await dispatcher
    .put(`/api/routes/${id}/assignment`, { version, assignment })
    .expect(200);
  return body;
}
