import {
  MAX_PROOF_FILE_BYTES,
  type DriverRoute,
  type ProofOfDeliveryView,
} from '@haulboard/contracts';
import { FileStorage } from '../../src/modules/fleet/storage/file-storage';
import { createTestApp, type TestApp, type TestClient } from '../support/app';
import { shipmentBody } from '../support/shipments';
import {
  createDriver,
  createRoute,
  createVehicle,
  deliveries,
  JPEG,
  ownFleetLeg,
  PNG,
  putAssignment,
  startedRoute,
} from './fixtures';

describe('the work of a driver', () => {
  let t: TestApp;
  let dispatcher: TestClient;
  let customer: { id: string };
  let customerUser: TestClient;

  beforeAll(async () => {
    // The shipments follow the driver here. What others make of that is tested elsewhere.
    t = await createTestApp({ consumers: ['shipments'] });
    dispatcher = await t.as('dispatcher');
    customer = await t.createCustomer('Fernwood Kitchenware');
    customerUser = await t.as('customer', customer.id);
  });
  afterAll(() => t.close());

  const url = (stopId: string, step: 'arrive' | 'complete' | 'fail') =>
    `/api/driver/stops/${stopId}/${step}`;
  const deliver = (driver: TestClient, stopId: string, name = 'Jo Doe') =>
    driver
      .post(url(stopId, 'complete'))
      .field('recipientName', name)
      .attach('photo', JPEG, 'photo.jpg')
      .attach('signature', PNG, 'signature.png');
  const reason = 'Nobody was there to take the goods';

  const eventsOf = async (stopId: string) => {
    const events = await t.prisma.outboxEvent.findMany({
      where: { aggregateId: stopId },
      orderBy: { id: 'asc' },
    });
    return events.map(({ type, payload }) => ({ type, payload }));
  };
  const statusOf = async (shipmentId: string) => {
    await t.settle();
    const { body } = await dispatcher.get(`/api/shipments/${shipmentId}`).expect(200);
    return body.status as string;
  };

  describe('today', () => {
    it('shows the driver where to go, and not who pays', async () => {
      const { legId, reference } = await ownFleetLeg(t, customer.id);
      const { route, driver } = await startedRoute(t, dispatcher, [
        { legId, kind: 'pickup' },
        { legId, kind: 'delivery' },
      ]);
      const { body } = await driver.get('/api/driver/routes').expect(200);
      const { origin, destination, parcels } = shipmentBody();
      const shipment = { reference, parcelCount: parcels.length };
      expect(body.routes).toMatchObject([
        {
          id: route.id,
          status: 'started',
          vehicle: route.vehicle,
          stops: [
            { position: 1, kind: 'pickup', status: 'planned', address: origin, shipment },
            { position: 2, kind: 'delivery', address: destination, cancelled: false },
          ],
        },
      ]);
      expect(JSON.stringify(body)).not.toMatch(/customer|price/i);
    });

    it('shows a draft of today, but no other day and no other driver', async () => {
      const [driver, van] = [await createDriver(t), await createVehicle(t)];
      const pair = { driverId: driver.id, vehicleId: van.id };
      const { legId } = await ownFleetLeg(t, customer.id);
      const draft = await putAssignment(
        dispatcher,
        await createRoute(t, dispatcher, { legIds: [legId] }),
        pair,
      );
      await putAssignment(
        dispatcher,
        await createRoute(t, dispatcher, { day: '2099-01-03' }),
        pair,
      );

      const { body } = await driver.client.get('/api/driver/routes').expect(200);
      expect(body.routes.map(({ id }: DriverRoute) => id)).toEqual([draft.id]);
      const early = await deliver(driver.client, draft.stops[0]!.id).expect(409);
      expect(early.body.error.code).toBe('route_not_started');

      const other = await createDriver(t);
      const empty = await other.client.get('/api/driver/routes').expect(200);
      expect(empty.body).toEqual({ routes: [] });
      await dispatcher.get('/api/driver/routes').expect(403);
      await customerUser.get('/api/driver/routes').expect(403);
    });

    it('hides the stops of other drivers', async () => {
      const { legId } = await ownFleetLeg(t, customer.id);
      const { stopIds } = await startedRoute(t, dispatcher, deliveries(legId));
      const stranger = (await createDriver(t)).client;
      await stranger.post(url(stopIds[0]!, 'arrive')).expect(404);
      await stranger.post(url(stopIds[0]!, 'fail'), { reason }).expect(404);
      await deliver(stranger, stopIds[0]!).expect(404);
      expect(await eventsOf(stopIds[0]!)).toEqual([]);
    });
  });

  describe('delivering', () => {
    it('leads from the start to a delivered shipment with its proof', async () => {
      const { legId, shipmentId } = await ownFleetLeg(t, customer.id);
      const { route, driver, stopIds } = await startedRoute(t, dispatcher, deliveries(legId));
      const [stopId] = stopIds as [string];
      expect(await statusOf(shipmentId)).toBe('out_for_delivery');

      const arrived = await driver.post(url(stopId, 'arrive')).expect(200);
      expect(arrived.body.stops[0]).toMatchObject({ status: 'arrived', finishedAt: null });
      const { body: done } = await deliver(driver, stopId).expect(200);
      expect(done).toMatchObject({
        status: 'finished',
        stops: [{ status: 'completed', recipientName: 'Jo Doe' }],
      });
      const { finishedAt } = done;
      expect(finishedAt).toBe(done.stops[0].finishedAt);
      expect((await dispatcher.get(`/api/routes/${route.id}`).expect(200)).body).toMatchObject({
        status: 'finished',
        stops: [{ status: 'completed', finishedAt }],
      });
      expect(await statusOf(shipmentId)).toBe('delivered');

      const list = await customerUser.get(`/api/shipments/${shipmentId}/proofs`).expect(200);
      expect(list.body).toMatchObject([{ recipientName: 'Jo Doe', deliveredAt: finishedAt }]);
      const [proof] = list.body as [ProofOfDeliveryView];
      expect(await eventsOf(stopId)).toEqual([
        {
          type: 'stop.completed',
          payload: { stopId, legId, kind: 'delivery', completedAt: finishedAt, podId: proof.id },
        },
      ]);

      const photo = await customerUser.get(proof.photoUrl!).expect(200);
      expect(photo.headers).toMatchObject({
        'content-type': 'image/jpeg',
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      });
      expect(photo.body).toEqual(JPEG);
      const signature = await dispatcher.get(proof.signatureUrl!).expect(200);
      expect(signature.body).toEqual(PNG);

      const stranger = await t.as('customer', (await t.createCustomer()).id);
      for (const path of [`/api/shipments/${shipmentId}/proofs`, proof.photoUrl!]) {
        await stranger.get(path).expect(404);
        await driver.get(path).expect(403);
        await t.anonymous().get(path).expect(401);
      }
      // A proof cannot be reached through another shipment either.
      const other = await ownFleetLeg(t, customer.id);
      await customerUser.get(proof.photoUrl!.replace(shipmentId, other.shipmentId)).expect(404);
    });

    it('completes a stop once, however often the phone asks', async () => {
      const { legId } = await ownFleetLeg(t, customer.id);
      const { driver, stopIds } = await startedRoute(t, dispatcher, deliveries(legId));
      const [stopId] = stopIds as [string];
      const storage = t.app.get(FileStorage);
      const [put, remove] = [jest.spyOn(storage, 'put'), jest.spyOn(storage, 'remove')];

      const answers = await Promise.all([
        deliver(driver, stopId, 'First'),
        deliver(driver, stopId, 'Second'),
        deliver(driver, stopId, 'Third'),
      ]);
      expect(answers.map(({ status }) => status)).toEqual([200, 200, 200]);
      const names = answers.map(({ body }) => body.stops[0].recipientName as string);
      expect(new Set(names).size).toBe(1);
      const late = await deliver(driver, stopId, 'Fourth').expect(200);
      expect(late.body.stops[0].recipientName).toBe(names[0]);

      expect(await t.prisma.proofOfDelivery.count({ where: { stopId } })).toBe(1);
      expect(await eventsOf(stopId)).toHaveLength(1);
      // Of all the files that were stored, only those of the first report are left.
      expect(put.mock.calls.length - remove.mock.calls.length).toBe(2);
      jest.restoreAllMocks();
    });

    it('needs a name, and a real picture that is not too large', async () => {
      const { legId } = await ownFleetLeg(t, customer.id);
      const { driver, stopIds } = await startedRoute(t, dispatcher, deliveries(legId));
      const path = url(stopIds[0]!, 'complete');

      const nothing = await driver.post(path).expect(422);
      expect(nothing.body.error.details.map((detail: { path: string }) => detail.path)).toEqual([
        'recipientName',
        'photo',
      ]);
      const page = await driver
        .post(path)
        .field('recipientName', 'Jo Doe')
        .attach('photo', JPEG, 'photo.jpg')
        .attach('signature', Buffer.from('<html>'), 'signature.png')
        .expect(422);
      expect(page.body.error.details).toEqual([
        { path: 'signature', message: 'Must be a JPEG or a PNG' },
      ]);
      const large = Buffer.concat([JPEG, Buffer.alloc(MAX_PROOF_FILE_BYTES)]);
      await driver
        .post(path)
        .field('recipientName', 'Jo Doe')
        .attach('photo', large, 'photo.jpg')
        .expect(413);
      expect(await eventsOf(stopIds[0]!)).toEqual([]);
    });

    it('believes the phone about the time, within reason', async () => {
      const legs = [
        await ownFleetLeg(t, customer.id),
        await ownFleetLeg(t, customer.id),
        await ownFleetLeg(t, customer.id),
      ];
      const { route, driver, stopIds } = await startedRoute(
        t,
        dispatcher,
        deliveries(...legs.map(({ legId }) => legId)),
      );
      // An hour on the road, most of it without a connection.
      const startedAt = new Date(Date.now() - 60 * 60_000);
      await t.prisma.route.update({ where: { id: route.id }, data: { startedAt } });
      const arriveAt = async (stopId: string, occurredAt: Date) => {
        const input = { occurredAt: occurredAt.toISOString() };
        const { body } = await driver.post(url(stopId, 'arrive'), input).expect(200);
        const stop = (body as DriverRoute).stops.find(({ id }) => id === stopId)!;
        return new Date(stop.arrivedAt!).getTime();
      };
      const [one, two, three] = stopIds as [string, string, string];

      const halfAnHourAgo = new Date(Date.now() - 30 * 60_000);
      expect(await arriveAt(one, halfAnHourAgo)).toBe(halfAnHourAgo.getTime());
      expect(await arriveAt(two, new Date('2020-01-01T00:00:00.000Z'))).toBe(startedAt.getTime());
      expect(await arriveAt(three, new Date('2099-01-01T00:00:00.000Z'))).toBeLessThanOrEqual(
        Date.now(),
      );
    });
  });

  it('never puts a delivery before the pickup of the same goods', async () => {
    const [one, two] = [await ownFleetLeg(t, customer.id), await ownFleetLeg(t, customer.id)];
    const { route, driver, stopIds } = await startedRoute(t, dispatcher, [
      { legId: one.legId, kind: 'pickup' },
      { legId: two.legId, kind: 'pickup' },
      { legId: one.legId, kind: 'delivery' },
      { legId: two.legId, kind: 'delivery' },
    ]);
    const startedAt = new Date(Date.now() - 60 * 60_000);
    await t.prisma.route.update({ where: { id: route.id }, data: { startedAt } });
    const [pickupOne, pickupTwo, deliveryOne, deliveryTwo] = stopIds as [
      string,
      string,
      string,
      string,
    ];
    // The pickups get our time. After that, the phone is ten minutes slow.
    await driver.post(url(pickupOne, 'complete')).expect(200);
    await driver.post(url(pickupTwo, 'complete')).expect(200);
    const occurredAt = new Date(Date.now() - 10 * 60_000).toISOString();
    await deliver(driver, deliveryOne).field('occurredAt', occurredAt).expect(200);
    const { body } = await driver
      .post(url(deliveryTwo, 'fail'), { reason, occurredAt })
      .expect(200);

    const times = (body as DriverRoute).stops.map(({ finishedAt }) => finishedAt);
    expect(times.slice(2)).toEqual(times.slice(0, 2));
    expect(await statusOf(one.shipmentId)).toBe('delivered');
    expect(await statusOf(two.shipmentId)).toBe('exception');
  });

  describe('when something goes wrong', () => {
    it('gives the reason to the shipment, and lets the leg go on another route', async () => {
      const { legId, shipmentId } = await ownFleetLeg(t, customer.id);
      const { driver, stopIds } = await startedRoute(t, dispatcher, deliveries(legId));
      const [stopId] = stopIds as [string];
      const { body } = await driver.post(url(stopId, 'fail'), { reason }).expect(200);
      expect(body).toMatchObject({
        status: 'finished',
        stops: [{ status: 'failed', failureReason: reason }],
      });
      await driver.post(url(stopId, 'fail'), { reason: 'Another reason' }).expect(200);
      expect((await deliver(driver, stopId).expect(409)).body.error.code).toBe('stop_failed');
      expect(await eventsOf(stopId)).toMatchObject([{ type: 'stop.failed', payload: { reason } }]);

      expect(await statusOf(shipmentId)).toBe('exception');
      const { body: shipment } = await customerUser.get(`/api/shipments/${shipmentId}`).expect(200);
      expect(shipment.history.at(-1)).toMatchObject({ to: 'exception', source: 'driver', reason });

      const second = await startedRoute(t, dispatcher, deliveries(legId));
      await deliver(second.driver, second.stopIds[0]!).expect(200);
      expect(await statusOf(shipmentId)).toBe('delivered');
      const late = await second.driver
        .post(url(second.stopIds[0]!, 'fail'), { reason })
        .expect(409);
      expect(late.body.error.code).toBe('stop_completed');
    });

    it('collects goods before it delivers them', async () => {
      const { legId, shipmentId } = await ownFleetLeg(t, customer.id);
      const { driver, stopIds } = await startedRoute(t, dispatcher, [
        { legId, kind: 'pickup' },
        { legId, kind: 'delivery' },
      ]);
      const [pickup, delivery] = stopIds as [string, string];
      expect(await statusOf(shipmentId)).toBe('booked');
      const early = await deliver(driver, delivery).expect(409);
      expect(early.body.error).toMatchObject({
        code: 'not_picked_up',
        message: 'Pick up these goods first, at stop 1',
      });

      const { body } = await driver.post(url(pickup, 'complete')).expect(200);
      expect(body).toMatchObject({
        status: 'started',
        stops: [{ status: 'completed' }, { status: 'planned' }],
      });
      expect(await eventsOf(pickup)).toMatchObject([
        { type: 'stop.completed', payload: { kind: 'pickup', podId: null } },
      ]);
      expect(await statusOf(shipmentId)).toBe('picked_up');
      await deliver(driver, delivery).expect(200);
      expect(await statusOf(shipmentId)).toBe('delivered');
    });

    it('closes the delivery as well when a pickup fails, with one event', async () => {
      const { legId, shipmentId } = await ownFleetLeg(t, customer.id);
      const { driver, stopIds } = await startedRoute(t, dispatcher, [
        { legId, kind: 'pickup' },
        { legId, kind: 'delivery' },
      ]);
      const [pickup, delivery] = stopIds as [string, string];
      const notReady = 'The goods were not ready';
      const { body } = await driver.post(url(pickup, 'fail'), { reason: notReady }).expect(200);
      expect(body).toMatchObject({
        status: 'finished',
        stops: [
          { status: 'failed', failureReason: notReady },
          { status: 'failed', failureReason: 'The goods were not picked up' },
        ],
      });
      expect(await eventsOf(delivery)).toEqual([]);
      expect(await statusOf(shipmentId)).toBe('exception');
    });

    it('does not pick up a shipment that was cancelled on the way', async () => {
      const { legId, shipmentId } = await ownFleetLeg(t, customer.id);
      const { driver, stopIds } = await startedRoute(t, dispatcher, [
        { legId, kind: 'pickup' },
        { legId, kind: 'delivery' },
      ]);
      await customerUser.post(`/api/shipments/${shipmentId}/cancel`).expect(200);
      const { body: today } = await driver.get('/api/driver/routes').expect(200);
      expect(today.routes[0].stops[0].cancelled).toBe(true);
      const { body } = await driver.post(url(stopIds[0]!, 'complete')).expect(409);
      expect(body.error.code).toBe('shipment_cancelled');

      const skipped = await driver
        .post(url(stopIds[0]!, 'fail'), { reason: 'The shipment was cancelled' })
        .expect(200);
      expect(skipped.body.status).toBe('finished');
      expect(await statusOf(shipmentId)).toBe('cancelled');
    });

    it('needs a reason that somebody can read', async () => {
      const { legId } = await ownFleetLeg(t, customer.id);
      const { driver, stopIds } = await startedRoute(t, dispatcher, deliveries(legId));
      await driver.post(url(stopIds[0]!, 'fail'), { reason: ' ' }).expect(422);
      expect(await eventsOf(stopIds[0]!)).toEqual([]);
    });
  });
});
