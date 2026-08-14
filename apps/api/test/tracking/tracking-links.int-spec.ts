import type { ShipmentStatus, TrackingLink } from '@haulboard/contracts';
import { ShipmentStatusService } from '../../src/modules/shipments/shipment-status.service';
import { systemContext } from '../../src/platform/auth/auth-context';
import { createTestApp, type TestApp, type TestClient } from '../support/app';
import { address, bookedShipment, shipmentBody } from '../support/shipments';

describe('tracking links', () => {
  let t: TestApp;
  let customerId: string;
  let client: TestClient;
  let neighbour: TestClient;

  beforeAll(async () => {
    t = await createTestApp();
    customerId = (await t.createCustomer()).id;
    client = await t.as('customer', customerId);
    neighbour = await t.as('customer', (await t.createCustomer()).id);
  });
  afterAll(() => t.close());

  const linkUrl = (shipmentId: string) => `/api/shipments/${shipmentId}/tracking-link`;
  const makeLink = async (shipmentId: string, by = client): Promise<TrackingLink> =>
    (await by.post(linkUrl(shipmentId)).expect(200)).body;
  const tokenOf = ({ url }: TrackingLink) => url.split('/').at(-1)!;
  const open = (token: string) => t.anonymous().get(`/public/track/${token}`);

  describe('for a stranger', () => {
    it('shows cities, dates and statuses, and nothing that names a person', async () => {
      const { body: created } = await client
        .post(
          '/api/shipments',
          shipmentBody({
            customerRef: 'PO-PRIVATE',
            destination: { ...address('Ada Reader'), line2: 'Flat 7', phone: '555-0100' },
          }),
        )
        .expect(201);
      await t.prisma.$transaction((tx) =>
        t.app.get(ShipmentStatusService).transition(tx, systemContext('test'), {
          shipmentId: created.id,
          to: 'cancelled',
          reason: 'Ada Reader moved, call 555-0100',
        }),
      );

      const answer = await open(tokenOf(await makeLink(created.id))).expect(200);
      const time = expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
      const chicago = { city: 'Chicago', region: 'IL', country: 'US' };
      expect(answer.body).toEqual({
        reference: created.reference,
        status: 'cancelled',
        statusOccurredAt: time,
        from: chicago,
        to: chicago,
        promisedAt: null,
        estimatedAt: null,
        deliveredAt: null,
        steps: [
          { status: 'created', occurredAt: time },
          { status: 'cancelled', occurredAt: time },
        ],
      });
      expect(answer.headers['cache-control']).toBe('no-store');
    });

    it('answers the same for every link that does not work', async () => {
      const { id } = await bookedShipment(t, customerId);
      const token = tokenOf(await makeLink(id));
      await open(token).expect(200);
      await client.delete(linkUrl(id)).expect(204);

      const wrong = [token, 'A'.repeat(22), 'short', `${token}x`, id, '%00', "'; --"];
      for (const value of wrong) {
        const answer = await open(encodeURIComponent(value)).expect(404);
        expect(answer.body.error).toEqual({
          code: 'not_found',
          message: 'Tracking link not found',
          requestId: expect.any(String),
        });
        expect(answer.headers['cache-control']).toBe('no-store');
      }
    });

    it('works until 90 days after the end of the journey', async () => {
      const { id } = await bookedShipment(t, customerId);
      const token = tokenOf(await makeLink(id));
      const since = (status: ShipmentStatus, daysAgo: number) =>
        t.prisma.shipment.update({
          where: { id },
          data: { status, statusOccurredAt: new Date(Date.now() - daysAgo * 24 * 60 * 60_000) },
        });

      for (const status of ['delivered', 'cancelled'] as const) {
        await since(status, 89);
        await open(token).expect(200);
        await since(status, 91);
        const { body } = await open(token).expect(404);
        expect(body.error.message).toBe('Tracking link not found');
        expect((await client.get(linkUrl(id)).expect(200)).body).toEqual({ link: null });
        await client.post(linkUrl(id)).expect(409);
      }
      await since('exception', 200);
      await open(token).expect(200);
    });

    it('is limited to 60 requests a minute for one address', async () => {
      const { id } = await bookedShipment(t, customerId);
      const token = tokenOf(await makeLink(id));
      const from = (ip: string, path = token) => open(path).set('X-Forwarded-For', ip);
      for (let i = 0; i < 60; i++) await from('203.0.113.7', i % 2 ? token : 'guess');

      const refused = await from('203.0.113.7').expect(429);
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
      await from('203.0.113.8').expect(200);
    });
  });

  it('gives a shipment one link, until it is turned off', async () => {
    const { id, reference } = await bookedShipment(t, customerId);
    const state = async () => (await client.get(linkUrl(id)).expect(200)).body;
    expect(await state()).toEqual({ link: null });

    const links = await Promise.all(Array.from({ length: 5 }, () => makeLink(id)));
    const [first] = links as [TrackingLink];
    expect(first.url).toMatch(/^http:\/\/localhost:5400\/track\/[\w-]{22}$/);
    for (const link of links) expect(link).toEqual(first);
    expect(await state()).toEqual({ link: first });

    await client.delete(linkUrl(id)).expect(204);
    await client.delete(linkUrl(id)).expect(204);
    expect(await state()).toEqual({ link: null });
    const second = await makeLink(id);
    expect(second.url).not.toBe(first.url);
    await open(tokenOf(first)).expect(404);
    await open(tokenOf(second)).expect(200);

    const rows = await t.prisma.auditLog.findMany({
      where: { entityId: id, action: { startsWith: 'tracking_link.' } },
      orderBy: { id: 'asc' },
    });
    const who = { actorId: client.userId, customerId, details: { reference } };
    expect(rows).toMatchObject([
      { ...who, action: 'tracking_link.created' },
      { ...who, action: 'tracking_link.turned_off' },
      { ...who, action: 'tracking_link.created' },
    ]);
  });

  it('are for the customer of the shipment and for dispatchers', async () => {
    const { id } = await bookedShipment(t, customerId);
    await neighbour.get(linkUrl(id)).expect(404);
    await neighbour.post(linkUrl(id)).expect(404);
    const link = await makeLink(id, await t.as('dispatcher'));
    await neighbour.delete(linkUrl(id)).expect(404);
    expect((await client.get(linkUrl(id)).expect(200)).body).toEqual({ link });

    const driver = await t.as('driver');
    await driver.post(linkUrl(id)).expect(403);
    await t.anonymous().get(linkUrl(id)).expect(401);
  });
});
