import type { ShipmentStatus, TimelineEntry } from '@haulboard/contracts';
import { randomUUID } from 'node:crypto';
import { TrackingService } from '../../src/modules/tracking/tracking.service';
import { createTestApp, type TestApp, type TestClient } from '../support/app';
import { bookedShipment } from '../support/shipments';

describe('the timeline of a shipment', () => {
  let t: TestApp;
  let customerId: string;
  let client: TestClient;

  beforeAll(async () => {
    t = await createTestApp({ consumers: ['shipments'] });
    customerId = (await t.createCustomer()).id;
    client = await t.as('customer', customerId);
  });
  afterAll(() => t.close());

  /** Carrier clocks may be a little ahead, so these come after the booking. */
  const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000);

  it('has every status and every scan, in the order that they happened', async () => {
    const { id, legIds } = await bookedShipment(t, customerId);
    const trackingNumber = `PX${randomUUID()}`;
    await t.prisma.shipmentLeg.update({ where: { id: legIds[0] }, data: { trackingNumber } });
    const scan = async (
      status: ShipmentStatus | null,
      description: string | null,
      city: string | null,
      occurredAt: Date,
    ) => {
      const region = city && 'IL';
      const event = { trackingNumber, code: 'TEST', status, description, city, region, occurredAt };
      const key = randomUUID();
      await t.app.get(TrackingService).record('pronghorn', { ...event, key });
      await t.settle();
    };
    const [first, second, third] = [inMinutes(1), inMinutes(2), inMinutes(3)];
    await scan('picked_up', 'Picked up', 'Chicago', first);
    await scan('exception', 'Nobody was at home', null, third);
    // From a scanner that was offline. The status of the shipment stays as it is.
    await scan('in_transit', 'On its way', 'Springfield', second);

    const { body } = await client.get(`/api/shipments/${id}/timeline`).expect(200);
    expect(body as TimelineEntry[]).toEqual([
      expect.objectContaining({ status: 'booked', place: null, source: 'system' }),
      {
        id: expect.any(String),
        status: 'picked_up',
        text: 'Picked up',
        place: 'Chicago, IL',
        source: 'carrier:pronghorn',
        occurredAt: first.toISOString(),
        recordedAt: expect.any(String),
      },
      expect.objectContaining({
        status: null,
        text: 'On its way',
        place: 'Springfield, IL',
        occurredAt: second.toISOString(),
      }),
      expect.objectContaining({ status: 'exception', text: 'Nobody was at home', place: null }),
    ]);
  });

  it('needs a login and a shipment that exists', async () => {
    const { id } = await bookedShipment(t, customerId);
    await t.anonymous().get(`/api/shipments/${id}/timeline`).expect(401);
    await client.get(`/api/shipments/${randomUUID()}/timeline`).expect(404);
    await client.get('/api/shipments/HB-2026-000001/timeline').expect(404);
    await (await t.as('driver')).get(`/api/shipments/${id}/timeline`).expect(403);
  });
});
