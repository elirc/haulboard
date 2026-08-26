import type {
  ExceptionDetail,
  ExceptionSummary,
  Page,
  ShipmentDetail,
  ShipmentStatus,
} from '@haulboard/contracts';
import { randomUUID } from 'node:crypto';
import { ShipmentStatusService } from '../../src/modules/shipments/shipment-status.service';
import { systemContext } from '../../src/platform/auth/auth-context';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { createTestApp, type TestApp, type TestClient } from '../support/app';
import { bookedShipment } from '../support/shipments';

const MINUTE_MS = 60_000;

describe('exceptions', () => {
  let t: TestApp;
  let dana: TestClient;
  let customerId: string;
  let customer: TestClient;

  beforeAll(async () => {
    t = await createTestApp();
    dana = await t.as('dispatcher');
    customerId = (await t.createCustomer()).id;
    customer = await t.as('customer', customerId);
  });
  afterAll(() => t.close());

  /** Every report is a minute later than the one before, and all of them are in the past. */
  let minute = -600;
  const report = (
    legId: string,
    status: ShipmentStatus,
    reason?: string,
    source: 'carrier:pronghorn' | 'system' = 'carrier:pronghorn',
  ) =>
    t.app.get(PrismaService).transaction((tx) =>
      t.app.get(ShipmentStatusService).recordLegStatus(tx, systemContext('test'), {
        legId,
        status,
        source,
        reason,
        occurredAt: new Date(Date.now() + ++minute * MINUTE_MS),
      }),
    );

  const shipment = async ({ label = true } = {}) => {
    const { id, legIds } = await bookedShipment(t, customerId);
    const legId = legIds[0]!;
    if (label) {
      const trackingNumber = `PX${randomUUID()}`;
      await t.prisma.shipmentLeg.update({ where: { id: legId }, data: { trackingNumber } });
    }
    return { id, legId };
  };
  /** Nobody was at home. */
  const failedDelivery = async () => {
    const { id, legId } = await shipment();
    await report(legId, 'out_for_delivery');
    await report(legId, 'exception', 'Nobody was at home');
    return { id, legId, exception: await openExceptionOf(id) };
  };

  const list = async (query: string, client = dana): Promise<Page<ExceptionSummary>> =>
    (await client.get(`/api/exceptions?${query}`).expect(200)).body;
  const openExceptionOf = async (shipmentId: string): Promise<ExceptionSummary> => {
    const { items } = await list(`shipmentId=${shipmentId}`);
    expect(items).toHaveLength(1);
    return items[0]!;
  };
  const get = async (id: string): Promise<ExceptionDetail> =>
    (await dana.get(`/api/exceptions/${id}`).expect(200)).body;
  const shipmentNow = async (id: string): Promise<ShipmentDetail> =>
    (await customer.get(`/api/shipments/${id}`).expect(200)).body;
  const resume = (id: string) => dana.post(`/api/exceptions/${id}/resume`);
  const assign = (id: string, assigneeId: string | null, previousId: string | null, by = dana) =>
    by.put(`/api/exceptions/${id}/assignee`, { assigneeId, previousId });

  describe('open and end with the status', () => {
    it('of a carrier that has a problem and then goes on', async () => {
      const { id, legId, exception } = await failedDelivery();
      expect(exception).toMatchObject({
        shipment: { id, status: 'exception' },
        customer: { id: customerId },
        reason: 'Nobody was at home',
        source: 'carrier:pronghorn',
        carrier: { id: 'pronghorn' },
        trackingNumber: expect.stringMatching(/^PX/),
        assignee: null,
        resolvedAt: null,
      });

      await report(legId, 'out_for_delivery');
      expect((await list(`shipmentId=${id}`)).items).toEqual([]);
      expect((await list(`shipmentId=${id}&state=resolved`)).items).toMatchObject([
        { id: exception.id, resolution: 'moved_on', resolvedAt: expect.any(String) },
      ]);
      expect(await get(exception.id)).toMatchObject({ resolvedBy: null, resumesTo: null });
    });

    it('when the shipment is cancelled', async () => {
      const { id, exception } = await failedDelivery();
      await dana.post(`/api/shipments/${id}/cancel`, { reason: 'Refused' }).expect(200);
      expect(await get(exception.id)).toMatchObject({
        resolution: 'cancelled',
        resolvedBy: { id: dana.userId },
      });
    });

    it('and show the latest report while they are open', async () => {
      const { id, legId, exception } = await failedDelivery();
      await report(legId, 'exception', 'The parcel is going back to the sender');
      const now = await openExceptionOf(id);
      expect(now).toMatchObject({
        id: exception.id,
        reason: 'The parcel is going back to the sender',
        createdAt: exception.createdAt,
      });
      expect(Date.parse(now.occurredAt)).toBeGreaterThan(Date.parse(exception.occurredAt));
    });
  });

  describe('the queue', () => {
    it('starts with the one that waits longest, page by page', async () => {
      const ids: string[] = [];
      for (let i = 0; i < 3; i++) {
        const { exception } = await failedDelivery();
        await assign(exception.id, dana.userId, null).expect(200);
        ids.push(exception.id);
      }
      const first = await list('assignee=me&limit=2');
      expect(first.items.map(({ id }) => id)).toEqual(ids.slice(0, 2));
      const second = await list(`assignee=me&limit=2&cursor=${first.nextCursor}`);
      expect(second.items.map(({ id }) => id)).toEqual(ids.slice(2));
      expect(second.nextCursor).toBeNull();

      const { exception } = await failedDelivery();
      const free = (await list('assignee=nobody&limit=100')).items.map(({ id }) => id);
      expect(free).toContain(exception.id);
      expect(free).not.toContain(ids[0]);
    });

    it('gives an exception to one dispatcher, also when two take it at once', async () => {
      const { exception } = await failedDelivery();
      const omar = await t.as('dispatcher');
      const answers = await Promise.all([
        assign(exception.id, dana.userId, null),
        assign(exception.id, omar.userId, null, omar),
      ]);
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
      const { assignee } = await get(exception.id);
      expect(answers.find(({ status }) => status === 409)!.body.error).toMatchObject({
        code: 'assignee_changed',
        details: { assignee },
      });

      // Who got it can click again, hand it on, and give it back.
      const winner = assignee!.id;
      await assign(exception.id, winner, null).expect(200);
      const other = winner === dana.userId ? omar.userId : dana.userId;
      await assign(exception.id, other, winner).expect(200);
      const { body } = await assign(exception.id, null, other).expect(200);
      expect(body.assignee).toBeNull();
    });

    it('only goes to people who work in dispatch', async () => {
      const { exception } = await failedDelivery();
      const { userId } = await t.as('warehouse');
      const refused = await assign(exception.id, userId, null).expect(422);
      expect(refused.body.error.details).toMatchObject([{ path: 'assigneeId' }]);

      const { body } = await dana.get('/api/exceptions/assignees').expect(200);
      const ids = (body as { id: string }[]).map(({ id }) => id);
      expect(ids).toContain(dana.userId);
      expect(ids).not.toContain(userId);
      expect(Object.keys(body[0]).sort()).toEqual(['id', 'name']);
    });
  });

  it('keep notes in order, with who wrote them, also after the end', async () => {
    const { legId, exception } = await failedDelivery();
    const url = `/api/exceptions/${exception.id}/notes`;
    await dana.post(url, { text: '  Called the shop, gate code 4411 ' }).expect(201);
    await report(legId, 'delivered');
    const admin = await t.as('admin');
    const { body } = await admin.post(url, { text: 'The shop has it' }).expect(201);
    expect(body.notes).toMatchObject([
      { text: 'Called the shop, gate code 4411', author: { id: dana.userId } },
      { text: 'The shop has it', author: { id: admin.userId } },
    ]);
    await dana.post(url, { text: ' ' }).expect(422);
  });

  describe('resume', () => {
    it('sends goods that the carrier has on their way again', async () => {
      const { id, legId, exception } = await failedDelivery();
      expect((await get(exception.id)).resumesTo).toBe('in_transit');
      const { body } = await resume(exception.id).expect(200);
      expect(body).toMatchObject({
        shipment: { status: 'in_transit' },
        resolution: 'resumed',
        resolvedBy: { id: dana.userId },
        resumesTo: null,
      });
      const now = await shipmentNow(id);
      expect(now).toMatchObject({ status: 'in_transit', legs: [{ status: 'in_transit' }] });
      expect(now.history.at(-1)).toMatchObject({ from: 'exception', source: 'user', reason: null });
      const audit = await t.prisma.auditLog.findMany({ where: { entityId: id } });
      expect(audit.map(({ action }) => action)).toContain('shipment.resumed');

      // The next scan counts from there.
      minute = 0;
      await report(legId, 'delivered');
      expect((await shipmentNow(id)).status).toBe('delivered');
      minute = -300;
    });

    it('waits for the pickup again when nobody has the goods', async () => {
      const { id } = await shipment();
      const { bookedAt } = await shipmentNow(id);
      const reason = 'The gate was closed';
      await dana.post(`/api/shipments/${id}/exceptions`, { reason }).expect(201);
      const exception = await openExceptionOf(id);
      expect(exception).toMatchObject({ reason, source: 'user' });

      await resume(exception.id).expect(200);
      expect(await shipmentNow(id)).toMatchObject({ status: 'booked', bookedAt });
      // Not a second booking: that event buys labels.
      const where = { aggregateId: id, type: 'shipment.booked' };
      expect(await t.prisma.outboxEvent.count({ where })).toBe(1);
      await customer.post(`/api/shipments/${id}/cancel`).expect(200);
    });

    it('needs a label, or other legs', async () => {
      const { id, legId } = await shipment({ label: false });
      await report(legId, 'exception', 'Pronghorn refused the label', 'system');
      const exception = await openExceptionOf(id);
      expect((await get(exception.id)).resumesTo).toBeNull();
      const refused = await resume(exception.id).expect(409);
      expect(refused.body.error.code).toBe('label_missing');

      const legs = [{ carrierId: 'own_fleet' }];
      await dana.put(`/api/shipments/${id}/legs`, { legs }).expect(200);
      await resume(exception.id).expect(200);
      expect((await shipmentNow(id)).status).toBe('booked');
    });

    it('ends the exception that the dispatcher looked at, and not a newer one', async () => {
      const { id, legId, exception: old } = await failedDelivery();
      await report(legId, 'out_for_delivery');
      await report(legId, 'exception', 'The parcel is damaged');
      const refused = await resume(old.id).expect(409);
      expect(refused.body.error.code).toBe('exception_resolved');
      expect(await openExceptionOf(id)).toMatchObject({ reason: 'The parcel is damaged' });
      await assign(old.id, dana.userId, null).expect(409);
    });
  });

  it('reopen a shipment that was delivered to the wrong place', async () => {
    const { id, legId } = await shipment();
    await report(legId, 'delivered');
    const problem = { reason: 'It went to number 18' };
    const url = `/api/shipments/${id}/exceptions`;
    await customer.post(url, problem).expect(403);
    await dana.post(url, { reason: ' ' }).expect(422);
    await dana.post(url, problem).expect(201);
    expect(await shipmentNow(id)).toMatchObject({ status: 'exception', deliveredAt: null });

    await resume((await openExceptionOf(id)).id).expect(200);
    expect(await shipmentNow(id)).toMatchObject({ status: 'in_transit', deliveredAt: null });
  });

  it('are for dispatchers only', async () => {
    const { exception } = await failedDelivery();
    for (const client of [customer, await t.as('warehouse'), await t.as('billing')]) {
      await client.get('/api/exceptions').expect(403);
      await client.get(`/api/exceptions/${exception.id}`).expect(403);
      await client.post(`/api/exceptions/${exception.id}/resume`).expect(403);
    }
    await dana.get(`/api/exceptions/${randomUUID()}`).expect(404);
  });
});
