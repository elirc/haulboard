import type { DomainEventPayloads, NotificationType, ShipmentStatus } from '@haulboard/contracts';
import { randomUUID } from 'node:crypto';
import { OutboxService } from '../../src/platform/outbox/outbox.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { createTestApp, type TestApp, type TestClient } from '../support/app';

const QUEUE = 'events.notifications';

type ShipmentEvent = {
  [T in NotificationType]: { type: T; payload: DomainEventPayloads[T] };
}[NotificationType];

describe('notifications', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp({ consumers: ['notifications'] });
  });
  afterAll(() => t.close());

  /** Publishes the events in one transaction, as one change to one shipment does. */
  const publish = async (customerId: string, ...events: ShipmentEvent[]) => {
    const aggregate = { type: 'shipment', id: randomUUID() };
    const outbox = t.app.get(OutboxService);
    await t.app.get(PrismaService).transaction(async (tx) => {
      for (const event of events) await outbox.publish(tx, { ...event, aggregate, customerId });
    });
    await t.settle();
    return aggregate.id;
  };

  const booked: ShipmentEvent = {
    type: 'shipment.booked',
    payload: { reference: 'SHP-1', legIds: [], serviceLevel: 'standard' },
  };
  const delivered: ShipmentEvent = {
    type: 'shipment.delivered',
    payload: {
      reference: 'SHP-1',
      deliveredAt: '2026-07-01T10:00:00.000Z',
      legIds: [],
      promisedDate: null,
    },
  };
  const exception: ShipmentEvent = {
    type: 'shipment.exception',
    payload: { reference: 'SHP-1', reason: 'Nobody at the address', legId: null },
  };
  const statusChanged = (to: ShipmentStatus): ShipmentEvent => ({
    type: 'shipment.status_changed',
    payload: {
      reference: 'SHP-1',
      from: 'in_transit',
      to,
      occurredAt: '2026-07-01T10:00:00.000Z',
      source: 'carrier:pronghorn',
    },
  });

  /** What the user got about one shipment. Dispatchers also hear about other tests. */
  const received = async (user: TestClient, shipmentId: string) => {
    const { body } = await user.get('/api/notifications?limit=100').expect(200);
    return body.items.filter((item: { subject: { id: string } }) => item.subject.id === shipmentId);
  };

  const messagesTo = (user: TestClient) =>
    t.prisma.outboundMessage.findMany({
      where: { userId: user.userId },
      orderBy: { channel: 'asc' },
    });

  describe('who hears about a shipment', () => {
    it('tells every active user of the account and nobody from another one', async () => {
      const [ours, theirs] = [await t.createCustomer(), await t.createCustomer()];
      const [first, second] = [await t.as('customer', ours.id), await t.as('customer', ours.id)];
      const outsider = await t.as('customer', theirs.id);
      const dispatcher = await t.as('dispatcher');
      const former = await t.as('customer', ours.id);
      await t.prisma.user.update({
        where: { id: former.userId },
        data: { disabledAt: new Date() },
      });

      const shipmentId = await publish(ours.id, delivered);

      for (const user of [first, second]) {
        expect(await received(user, shipmentId)).toEqual([
          expect.objectContaining({
            type: 'shipment.delivered',
            title: 'SHP-1 was delivered',
            occurredAt: '2026-07-01T10:00:00.000Z',
            readAt: null,
          }),
        ]);
      }
      expect(await received(outsider, shipmentId)).toEqual([]);
      expect(await received(dispatcher, shipmentId)).toEqual([]);
      expect(await t.prisma.notification.count({ where: { userId: former.userId } })).toBe(0);
    });

    it('tells dispatchers about exceptions as well', async () => {
      const { id } = await t.createCustomer();
      const customer = await t.as('customer', id);
      const dispatcher = await t.as('dispatcher');
      const warehouse = await t.as('warehouse');

      const shipmentId = await publish(id, exception);

      const expected = [expect.objectContaining({ body: 'Nobody at the address' })];
      expect(await received(customer, shipmentId)).toEqual(expected);
      expect(await received(dispatcher, shipmentId)).toEqual(expected);
      expect(await received(warehouse, shipmentId)).toEqual([]);
    });
  });

  it('is done with an event that nobody wants to hear about', async () => {
    const [quiet, closed] = [await t.createCustomer(), await t.createCustomer()];
    await t.as('customer', quiet.id);
    const former = await t.as('customer', closed.id);
    await t.prisma.user.update({
      where: { id: former.userId },
      data: { disabledAt: new Date() },
    });

    const shipmentIds = [
      await publish(quiet.id, statusChanged('out_for_delivery')),
      await publish(closed.id, delivered),
    ];

    for (const shipmentId of shipmentIds) {
      expect(await t.prisma.notification.count({ where: { subjectId: shipmentId } })).toBe(0);
      const { id } = await t.prisma.outboxEvent.findFirstOrThrow({
        where: { aggregateId: shipmentId },
      });
      const handled = { consumer: 'notifications', eventId: id };
      expect(await t.prisma.processedEvent.count({ where: handled })).toBe(1);
    }
  });

  describe('one notification per change', () => {
    it('says "delivered" once, although two events report it', async () => {
      const { id } = await t.createCustomer();
      const user = await t.as('customer', id);
      await user
        .put('/api/notifications/preferences/shipment.status_changed', { inApp: true })
        .expect(200);

      const shipmentId = await publish(id, statusChanged('delivered'), delivered);

      const items = await received(user, shipmentId);
      expect(items.map((item: { type: string }) => item.type)).toEqual(['shipment.delivered']);
    });

    it('ignores an event that arrives a second time', async () => {
      const { id } = await t.createCustomer();
      const user = await t.as('customer', id);
      const shipmentId = await publish(id, exception);

      const job = t.jobs.completed.findLast((done) => done.queue === QUEUE);
      await t.jobs.add(QUEUE, job!.name, job!.data, { jobId: `again-${randomUUID()}` });
      await t.settle();

      expect(await received(user, shipmentId)).toHaveLength(1);
      expect(await messagesTo(user)).toHaveLength(1);
    });
  });

  describe('email and texts', () => {
    const phone = '+12125550142';
    const timeZone = 'America/New_York';

    it('emails customers about a problem, and leaves the mailbox of dispatchers alone', async () => {
      const { id } = await t.createCustomer();
      const customer = await t.as('customer', id);
      const dispatcher = await t.as('dispatcher');

      await publish(id, delivered);
      const shipmentId = await publish(id, exception);

      const [email, ...others] = await messagesTo(customer);
      expect(others).toEqual([]);
      expect(email).toMatchObject({
        channel: 'email',
        recipient: customer.email,
        template: 'shipment.exception',
        subject: 'SHP-1 ran into a problem',
        customerId: id,
      });
      expect(email?.body).toContain('Nobody at the address');
      expect(email?.body).toContain(`/shipments/${shipmentId}`);
      expect(await messagesTo(dispatcher)).toEqual([]);
    });

    it('uses every channel that the user chose', async () => {
      const { id } = await t.createCustomer();
      const user = await t.as('customer', id);
      await user.put('/api/notifications/contact', { phone, timeZone }).expect(200);
      const chosen = { inApp: false, email: true, sms: true };
      await user.put('/api/notifications/preferences/shipment.delivered', chosen).expect(200);

      const shipmentId = await publish(id, delivered);

      expect(await received(user, shipmentId)).toEqual([]);
      const messages = await messagesTo(user);
      expect(messages.map((message) => message.recipient)).toEqual([user.email, phone]);
      expect(messages[1]).toMatchObject({
        channel: 'sms',
        body: 'Haulboard: SHP-1 was delivered.',
        timeZone,
      });
    });

    it('asks for a phone number before texts, and stops when it is removed', async () => {
      const { id } = await t.createCustomer();
      const user = await t.as('customer', id);
      const preference = '/api/notifications/preferences/shipment.booked';
      const { body } = await user.put(preference, { sms: true }).expect(422);
      expect(body.error.message).toBe('Add a phone number before you turn on texts');

      await user.put('/api/notifications/contact', { phone, timeZone }).expect(200);
      await user.put(preference, { sms: true }).expect(200);
      await publish(id, booked);
      expect(await messagesTo(user)).toHaveLength(1);

      await user.put('/api/notifications/contact', { phone: null, timeZone }).expect(200);
      await publish(id, booked);
      expect(await messagesTo(user)).toHaveLength(1);
    });

    it('takes back waiting texts when the number changes, and only then', async () => {
      const { id } = await t.createCustomer();
      const [user, colleague] = [await t.as('customer', id), await t.as('customer', id)];
      for (const person of [user, colleague]) {
        await person.put('/api/notifications/contact', { phone, timeZone }).expect(200);
        const chosen = { email: true, sms: true };
        await person.put('/api/notifications/preferences/shipment.booked', chosen).expect(200);
      }
      await publish(id, booked);
      const statuses = async (person: TestClient) =>
        (await messagesTo(person)).map(({ channel, status }) => `${channel} ${status}`).sort();

      await user
        .put('/api/notifications/contact', { phone, timeZone: 'America/Denver' })
        .expect(200);
      expect(await statuses(user)).toEqual(['email queued', 'sms queued']);

      const other = '+12125550143';
      await user.put('/api/notifications/contact', { phone: other, timeZone }).expect(200);
      expect(await statuses(user)).toEqual(['email queued', 'sms withdrawn']);
      expect(await statuses(colleague)).toEqual(['email queued', 'sms queued']);
    });

    it('checks the phone number and the time zone', async () => {
      const user = await t.as('customer', (await t.createCustomer()).id);
      const url = '/api/notifications/contact';
      expect((await user.get(url).expect(200)).body).toEqual({ phone: null, timeZone: null });

      await user.put(url, { phone: '212-555-0142', timeZone }).expect(422);
      await user.put(url, { phone, timeZone: 'Mars/Base' }).expect(422);
      await user.put(url, { phone, timeZone }).expect(200);
      expect((await user.get(url).expect(200)).body).toEqual({ phone, timeZone });
    });
  });

  describe('preferences', () => {
    it('shows each role what it can receive, with the defaults', async () => {
      const { id } = await t.createCustomer();
      const customer = await (await t.as('customer', id)).get('/api/notifications/preferences');
      expect(customer.body.items).toEqual([
        { type: 'shipment.booked', inApp: true, email: false, sms: false },
        { type: 'shipment.status_changed', inApp: false, email: false, sms: false },
        { type: 'shipment.delivered', inApp: true, email: false, sms: false },
        { type: 'shipment.exception', inApp: true, email: true, sms: false },
        { type: 'shipment.cancelled', inApp: true, email: false, sms: false },
      ]);

      const dispatcher = await (await t.as('dispatcher')).get('/api/notifications/preferences');
      expect(dispatcher.body.items).toEqual([
        { type: 'shipment.exception', inApp: true, email: false, sms: false },
      ]);
    });

    it('follows what each user chose, without affecting a colleague', async () => {
      const { id } = await t.createCustomer();
      const [changed, untouched] = [await t.as('customer', id), await t.as('customer', id)];
      const url = '/api/notifications/preferences';
      await changed.put(`${url}/shipment.status_changed`, { inApp: true }).expect(200);
      await changed.put(`${url}/shipment.booked`, { inApp: true }).expect(200);
      await changed.put(`${url}/shipment.booked`, { inApp: false }).expect(200);

      const first = await publish(id, booked);
      const second = await publish(id, statusChanged('out_for_delivery'));

      expect(await received(changed, first)).toHaveLength(0);
      expect(await received(changed, second)).toHaveLength(1);
      expect(await received(untouched, first)).toHaveLength(1);
      expect(await received(untouched, second)).toHaveLength(0);
    });

    it('changes one channel and leaves the others as they are', async () => {
      const user = await t.as('customer', (await t.createCustomer()).id);
      const url = '/api/notifications/preferences/shipment.exception';
      await user.put(url, { inApp: false }).expect(200);
      const { body } = await user.put(url, { email: false }).expect(200);
      expect(body).toEqual({
        type: 'shipment.exception',
        inApp: false,
        email: false,
        sms: false,
      });
      await user.put(url, {}).expect(422);
    });

    it('refuses types that the role never receives, and unknown ones', async () => {
      const dispatcher = await t.as('dispatcher');
      const url = '/api/notifications/preferences';
      await dispatcher.put(`${url}/shipment.booked`, { inApp: true }).expect(422);
      await dispatcher.put(`${url}/stock.low`, { inApp: true }).expect(422);
    });
  });

  describe('inbox', () => {
    /** Five notifications, one minute apart. Returned newest first, like the list. */
    const fill = async (userId: string) => {
      const rows = await t.prisma.notification.createManyAndReturn({
        data: [5, 4, 3, 2, 1].map((minute) => ({
          userId,
          type: 'shipment.booked',
          title: `Notification ${minute}`,
          subjectType: 'shipment',
          subjectId: randomUUID(),
          occurredAt: new Date(),
          createdAt: new Date(Date.UTC(2026, 6, 1, 12, minute)),
        })),
      });
      return rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    };
    const unread = async (user: TestClient) =>
      (await user.get('/api/notifications/unread-count').expect(200)).body.count;

    let user: TestClient;
    let other: TestClient;
    let rows: Awaited<ReturnType<typeof fill>>;
    beforeEach(async () => {
      user = await t.as('customer', (await t.createCustomer()).id);
      other = await t.as('customer', (await t.createCustomer()).id);
      rows = await fill(user.userId);
      await fill(other.userId);
    });

    it('pages through the list, newest first', async () => {
      const titles: string[] = [];
      let cursor = '';
      do {
        const { body } = await user.get(`/api/notifications?limit=2${cursor}`).expect(200);
        titles.push(...body.items.map((item: { title: string }) => item.title));
        cursor = body.nextCursor ? `&cursor=${body.nextCursor}` : '';
      } while (cursor);
      expect(titles).toEqual(rows.map((row) => row.title));
    });

    it('marks one as read, keeps the first time, and filters by unread', async () => {
      const { id } = rows[0]!;
      await user.post(`/api/notifications/${id}/read`).expect(204);
      const { readAt } = await t.prisma.notification.findUniqueOrThrow({ where: { id } });
      expect(readAt).not.toBeNull();

      await user.post(`/api/notifications/${id}/read`).expect(204);
      const again = await t.prisma.notification.findUniqueOrThrow({ where: { id } });
      expect(again.readAt).toEqual(readAt);

      expect(await unread(user)).toBe(4);
      const { body } = await user.get('/api/notifications?unread=true').expect(200);
      expect(body.items.map((item: { id: string }) => item.id)).toEqual(
        rows.slice(1).map((row) => row.id),
      );
    });

    it('hides the notifications of someone else', async () => {
      await other.post(`/api/notifications/${rows[0]!.id}/read`).expect(404);
      const admin = await t.as('admin');
      await admin.post(`/api/notifications/${rows[0]!.id}/read`).expect(404);
      await user.post('/api/notifications/not-an-id/read').expect(404);
      expect(await unread(user)).toBe(5);
    });

    it('marks all as read up to the newest one on the screen', async () => {
      const upTo = rows[2]!.createdAt.toISOString();
      await user.post('/api/notifications/read-all', { upTo }).expect(204);
      expect(await unread(user)).toBe(2);
      expect(await unread(other)).toBe(5);

      await user.post('/api/notifications/read-all', {}).expect(422);
    });

    it('needs a session', async () => {
      await t.anonymous().get('/api/notifications').expect(401);
    });
  });
});
