import type { RouteDetail, RouteSummary } from '@haulboard/contracts';
import { randomUUID } from 'node:crypto';
import { createTestApp, type TestApp, type TestClient } from '../support/app';
import { bookedShipment, shipmentBody } from '../support/shipments';
import { createWarehouse } from '../warehouses/fixtures';
import {
  createDriver,
  createRoute,
  createVehicle,
  deliveries,
  ownFleetLeg,
  putAssignment,
  putStops,
  today,
} from './fixtures';

describe('routes', () => {
  let t: TestApp;
  let dispatcher: TestClient;
  let customer: { id: string };

  beforeAll(async () => {
    t = await createTestApp();
    dispatcher = await t.as('dispatcher');
    customer = await t.createCustomer('Fernwood Kitchenware');
  });
  afterAll(() => t.close());

  const load = async (id: string): Promise<RouteDetail> =>
    (await dispatcher.get(`/api/routes/${id}`).expect(200)).body;
  const legsOf = ({ stops }: RouteDetail) => stops.map(({ leg }) => leg.id);
  const otherDay = '2026-01-05';

  describe('planning', () => {
    it('starts as an empty draft, and shows up in the list of its day', async () => {
      const warehouse = await createWarehouse(t);
      const input = { day: otherDay, warehouseId: warehouse.id, name: 'North, morning' };
      const { body: route } = await dispatcher.post('/api/routes', input).expect(201);
      expect(route).toMatchObject({
        day: otherDay,
        name: 'North, morning',
        warehouse: { id: warehouse.id, code: warehouse.code },
        status: 'draft',
        driver: null,
        vehicle: null,
        stops: [],
      });

      const ids = async (query: string): Promise<string[]> => {
        const { body } = await dispatcher
          .get(`/api/routes?warehouseId=${warehouse.id}&${query}`)
          .expect(200);
        return body.items.map(({ id }: RouteSummary) => id);
      };
      expect(await ids(`day=${otherDay}`)).toEqual([route.id]);
      expect(await ids(`day=${otherDay}&status=started`)).toEqual([]);
      expect(await ids('day=2026-01-06')).toEqual([]);
      await dispatcher.get('/api/routes').expect(422);
    });

    it('refuses a second route with the same name, and an unknown warehouse', async () => {
      const { id: warehouseId } = await createWarehouse(t);
      const input = { day: otherDay, warehouseId, name: 'South' };
      await dispatcher.post('/api/routes', input).expect(201);
      const again = await dispatcher.post('/api/routes', input).expect(409);
      expect(again.body.error.code).toBe('route_exists');
      await dispatcher.post('/api/routes', { ...input, day: '2026-01-06' }).expect(201);
      await dispatcher.post('/api/routes', { ...input, warehouseId: randomUUID() }).expect(404);
    });

    it('is only for dispatchers', async () => {
      const leg = await ownFleetLeg(t, customer.id);
      const route = await createRoute(t, dispatcher, { legIds: [leg.legId] });
      const others = [
        await t.as('customer', customer.id),
        await t.as('driver'),
        await t.as('warehouse'),
        await t.as('billing'),
      ];
      for (const client of others) {
        await client.get(`/api/routes/${route.id}`).expect(403);
        await client.get(`/api/routes?day=${today()}`).expect(403);
        await client.put(`/api/routes/${route.id}/stops`, { version: 2, stops: [] }).expect(403);
        await client.post(`/api/routes/${route.id}/start`, { version: 2 }).expect(403);
      }
      expect(await load(route.id)).toEqual(route);
    });
  });

  describe('stops', () => {
    it('adds, removes and reorders with one list', async () => {
      const stranger = await t.createCustomer('Quillon Books');
      const [one, two] = [await ownFleetLeg(t, customer.id), await ownFleetLeg(t, stranger.id)];
      const empty = await createRoute(t, dispatcher);

      const planned = await putStops(dispatcher, empty, [
        { legId: one.legId, kind: 'pickup' },
        { legId: two.legId, kind: 'delivery' },
        { legId: one.legId, kind: 'delivery' },
      ]);
      const { origin, destination } = shipmentBody();
      expect(planned.stops).toMatchObject([
        { position: 1, kind: 'pickup', address: origin, shipment: { reference: one.reference } },
        { position: 2, kind: 'delivery', customer: { name: 'Quillon Books' } },
        { position: 3, kind: 'delivery', address: destination },
      ]);
      expect(planned.stopCount).toBe(3);

      const changed = await putStops(dispatcher, planned, deliveries(two.legId, one.legId));
      expect(legsOf(changed)).toEqual([two.legId, one.legId]);
      expect(changed.stops.map(({ position }) => position)).toEqual([1, 2]);

      expect((await putStops(dispatcher, changed, [])).stops).toEqual([]);
    });

    it('refuses a change that was made on an old version, and keeps the newer one', async () => {
      const [one, two] = [await ownFleetLeg(t, customer.id), await ownFleetLeg(t, customer.id)];
      const seen = await createRoute(t, dispatcher);
      await putStops(dispatcher, seen, deliveries(one.legId));

      const late = await dispatcher
        .put(`/api/routes/${seen.id}/stops`, {
          version: seen.version,
          stops: deliveries(two.legId),
        })
        .expect(409);
      expect(late.body.error).toMatchObject({
        code: 'route_changed',
        details: { version: seen.version + 1 },
      });
      expect(legsOf(await load(seen.id))).toEqual([one.legId]);
    });

    it('names the stops that our fleet cannot take', async () => {
      const carrier = await bookedShipment(t, customer.id, ['pronghorn']);
      const own = await ownFleetLeg(t, customer.id);
      const { id, version } = await createRoute(t, dispatcher);
      const { body } = await dispatcher
        .put(`/api/routes/${id}/stops`, {
          version,
          stops: deliveries(own.legId, carrier.legIds[0]!, randomUUID()),
        })
        .expect(422);
      expect(body.error.details).toEqual([
        { path: 'stops.1.legId', message: `${carrier.reference} goes with pronghorn` },
        { path: 'stops.2.legId', message: 'This leg does not exist' },
      ]);
      expect((await load(id)).stops).toEqual([]);
    });

    it('keeps a leg on one route, until it is taken off', async () => {
      const { legId, reference } = await ownFleetLeg(t, customer.id);
      const first = await createRoute(t, dispatcher, { legIds: [legId] });
      const second = await createRoute(t, dispatcher);

      const change = { version: second.version, stops: deliveries(legId) };
      const taken = await dispatcher.put(`/api/routes/${second.id}/stops`, change).expect(409);
      expect(taken.body.error).toMatchObject({
        code: 'leg_taken',
        message: `Already on another route: ${reference} is on "North" of ${today()}`,
        details: [{ legId, routeId: first.id }],
      });

      await putStops(dispatcher, first, []);
      expect(legsOf(await putStops(dispatcher, second, deliveries(legId)))).toEqual([legId]);
    });

    it('gives a leg to one of two dispatchers who want it at the same moment', async () => {
      const { legId } = await ownFleetLeg(t, customer.id);
      const routes = [
        await createRoute(t, dispatcher),
        await createRoute(t, dispatcher),
        await createRoute(t, dispatcher),
      ];
      const answers = await Promise.all(
        routes.map(({ id, version }) =>
          dispatcher.put(`/api/routes/${id}/stops`, { version, stops: deliveries(legId) }),
        ),
      );
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 409, 409]);
      expect(await t.prisma.routeStop.count({ where: { legId } })).toBe(1);
    });

    it('has a constraint for code that forgets to ask', async () => {
      const { legId } = await ownFleetLeg(t, customer.id);
      await createRoute(t, dispatcher, { legIds: [legId] });
      const other = await createRoute(t, dispatcher);
      await expect(
        t.prisma.routeStop.create({
          data: { routeId: other.id, legId, kind: 'pickup', position: 1 },
        }),
      ).rejects.toThrow('route_stops_one_route_per_leg');
    });
  });

  describe('driver and vehicle', () => {
    it('lets a driver do two routes on one day in the same vehicle', async () => {
      const [driver, van] = [await createDriver(t), await createVehicle(t)];
      const pair = { driverId: driver.id, vehicleId: van.id };
      for (const route of [await createRoute(t, dispatcher), await createRoute(t, dispatcher)]) {
        expect(await putAssignment(dispatcher, route, pair)).toMatchObject({
          driver: { id: driver.id, name: 'driver' },
          vehicle: { id: van.id, code: van.code },
        });
      }
      expect(await t.prisma.driverAssignment.count({ where: { driverId: driver.id } })).toBe(1);
    });

    it('refuses a second vehicle for a driver, and a second driver for a vehicle', async () => {
      const [driver, other] = [await createDriver(t), await createDriver(t)];
      const [van, truck] = [await createVehicle(t), await createVehicle(t)];
      const pair = { driverId: driver.id, vehicleId: van.id };
      await putAssignment(dispatcher, await createRoute(t, dispatcher), pair);

      const route = await createRoute(t, dispatcher);
      const refused = async (assignment: { driverId: string; vehicleId: string }) => {
        const url = `/api/routes/${route.id}/assignment`;
        const { body } = await dispatcher.put(url, { version: 1, assignment }).expect(409);
        return body.error.code;
      };
      expect(await refused({ ...pair, vehicleId: truck.id })).toBe('driver_taken');
      expect(await refused({ ...pair, driverId: other.id })).toBe('vehicle_taken');

      const tomorrow = await createRoute(t, dispatcher, { day: '2099-01-01' });
      await putAssignment(dispatcher, tomorrow, { ...pair, vehicleId: truck.id });
    });

    it('frees the vehicle when its last route lets go of it', async () => {
      const [driver, other] = [await createDriver(t), await createDriver(t)];
      const [van, truck] = [await createVehicle(t), await createVehicle(t)];
      const route = await createRoute(t, dispatcher);
      const pair = { driverId: driver.id, vehicleId: van.id };

      const inVan = await putAssignment(dispatcher, route, pair);
      const inTruck = await putAssignment(dispatcher, inVan, { ...pair, vehicleId: truck.id });
      expect(inTruck.vehicle?.id).toBe(truck.id);

      const second = await createRoute(t, dispatcher);
      await putAssignment(dispatcher, second, { driverId: other.id, vehicleId: van.id });
      expect(await putAssignment(dispatcher, inTruck, null)).toMatchObject({
        driver: null,
        vehicle: null,
      });
      expect(await t.prisma.driverAssignment.count({ where: { driverId: driver.id } })).toBe(0);
    });

    it('gives a vehicle to one of two dispatchers who want it at the same moment', async () => {
      const van = await createVehicle(t);
      const requests = [
        { route: await createRoute(t, dispatcher), driver: await createDriver(t) },
        { route: await createRoute(t, dispatcher), driver: await createDriver(t) },
      ];
      const answers = await Promise.all(
        requests.map(({ route: { id, version }, driver }) =>
          dispatcher.put(`/api/routes/${id}/assignment`, {
            version,
            assignment: { driverId: driver.id, vehicleId: van.id },
          }),
        ),
      );
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
    });

    it('refuses unknown ids and a driver who can no longer sign in', async () => {
      const [driver, van] = [await createDriver(t), await createVehicle(t)];
      const { id } = await createRoute(t, dispatcher);
      const assign = (driverId: string, vehicleId: string) =>
        dispatcher.put(`/api/routes/${id}/assignment`, {
          version: 1,
          assignment: { driverId, vehicleId },
        });
      await assign(randomUUID(), van.id).expect(422);
      await assign(driver.id, randomUUID()).expect(422);
      await t.prisma.user.update({
        where: { id: driver.userId },
        data: { disabledAt: new Date() },
      });
      const { body } = await assign(driver.id, van.id).expect(409);
      expect(body.error.code).toBe('driver_not_active');
      expect((await load(id)).version).toBe(1);
    });
  });

  describe('start', () => {
    const planned = async (day?: string) => {
      const legs = [await ownFleetLeg(t, customer.id), await ownFleetLeg(t, customer.id)];
      const [driver, van] = [await createDriver(t), await createVehicle(t)];
      const route = await putAssignment(
        dispatcher,
        await createRoute(t, dispatcher, { day, legIds: legs.map(({ legId }) => legId) }),
        { driverId: driver.id, vehicleId: van.id },
      );
      return { route, legs, driver };
    };
    const start = ({ id, version }: RouteDetail) =>
      dispatcher.post(`/api/routes/${id}/start`, { version });

    const events = (routeId: string) =>
      t.prisma.outboxEvent.findMany({ where: { aggregateId: routeId } });

    it('starts once, and tells the other modules which stops there are', async () => {
      const { route, legs } = await planned();
      const answers = await Promise.all([start(route), start(route)]);
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);

      const started = await load(route.id);
      expect(started).toMatchObject({ status: 'started', finishedAt: null });
      const published = await events(route.id);
      expect(published).toHaveLength(1);
      expect(published[0]).toMatchObject({
        type: 'route.started',
        customerId: null,
        payload: {
          routeId: route.id,
          startedAt: started.startedAt,
          stops: started.stops.map(({ id, kind }, index) => ({
            stopId: id,
            legId: legs[index]!.legId,
            kind,
          })),
        },
      });
    });

    it('no longer changes after the start', async () => {
      const { route } = await planned();
      const { body: started } = await start(route).expect(200);
      const { version } = started;
      const answers = [
        await dispatcher.put(`/api/routes/${route.id}/stops`, { version, stops: [] }),
        await dispatcher.put(`/api/routes/${route.id}/assignment`, { version, assignment: null }),
        await start(started),
      ];
      for (const { status, body } of answers) {
        expect(status).toBe(409);
        expect(body.error.code).toBe('route_not_draft');
      }
      expect(await load(route.id)).toEqual(started);
    });

    it('needs a stop, a driver, and the right day', async () => {
      const code = async (route: RouteDetail) =>
        (await start(route).expect(409)).body.error.code as string;

      const { legId } = await ownFleetLeg(t, customer.id);
      expect(await code(await createRoute(t, dispatcher, { legIds: [legId] }))).toBe(
        'not_assigned',
      );
      const { route } = await planned();
      expect(await code(await putStops(dispatcher, route, []))).toBe('no_stops');
      expect(await code((await planned('2099-01-02')).route)).toBe('wrong_day');
      expect(await code((await planned(otherDay)).route)).toBe('wrong_day');
    });

    it('does not start with a cancelled shipment or a disabled driver', async () => {
      const { route, legs, driver } = await planned();
      const [gone, stays] = legs;
      await dispatcher.post(`/api/shipments/${gone!.shipmentId}/cancel`).expect(200);
      const refused = await start(route).expect(409);
      expect(refused.body.error).toMatchObject({
        code: 'leg_finished',
        message: `Take these off the route first: ${gone!.reference} is cancelled`,
      });

      const changed = await putStops(dispatcher, route, deliveries(stays!.legId));
      await t.prisma.user.update({ where: { id: driver.userId }, data: { role: 'dispatcher' } });
      expect((await start(changed).expect(409)).body.error.code).toBe('driver_not_active');
      expect(await events(route.id)).toEqual([]);
    });
  });
});
