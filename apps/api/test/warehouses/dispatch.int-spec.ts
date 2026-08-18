import type { OrderDetail } from '@haulboard/contracts';
import { createTestApp, type TestApp, type TestClient } from '../support/app';
import { bookLegs } from '../support/shipments';
import { box, expectMovementsToMatchLevels, pickedOrder, uniqueCode } from './fixtures';

describe('dispatch', () => {
  let t: TestApp;
  let staff: TestClient;
  let customer: { id: string };
  let customerUser: TestClient;

  beforeAll(async () => {
    t = await createTestApp();
    staff = await t.as('warehouse');
    customer = await t.createCustomer();
    customerUser = await t.as('customer', customer.id);
  });
  afterAll(() => t.close());

  /** One item, in one package. Its shipment is not booked yet. */
  async function packedOrder(quantity: number, found = quantity) {
    const order = await pickedOrder(t, staff, customer.id, [quantity], { found: [found] });
    const [skuId] = order.skuIds as [string];
    const packages = [box({ [skuId]: found })];
    const { body } = await staff
      .post(`/api/orders/${order.orderId}/pack`, { packages })
      .expect(200);
    const { shipment } = body as OrderDetail;
    return { ...order, skuId, binId: order.bins[0]!.id, shipmentId: shipment!.id };
  }

  /** The carrier has sold us the label, so the packages can go. */
  async function book(shipmentId: string, trackingNumber: string | null = uniqueCode('PH')) {
    const [id] = (await bookLegs(t, shipmentId)) as [string];
    await t.prisma.shipmentLeg.update({ where: { id }, data: { trackingNumber } });
  }

  const dispatch = (orderId: string) => staff.post(`/api/orders/${orderId}/dispatch`);
  const orderOf = async (id: string): Promise<OrderDetail> =>
    (await staff.get(`/api/orders/${id}`).expect(200)).body;
  const levelOf = (skuId: string, binId: string) =>
    t.prisma.stockLevel.findUnique({ where: { skuId_binId: { skuId, binId } } });
  const dispatchedEvents = (id: string) =>
    t.prisma.outboxEvent.findMany({ where: { type: 'order.dispatched', aggregateId: id } });

  it('takes the goods out of our stock and leaves the shipment to the carrier', async () => {
    const { orderId, reference, shipmentId, skuId, packing } = await packedOrder(4);
    await book(shipmentId);
    const { body } = await dispatch(orderId).expect(200);
    expect(body).toMatchObject({
      status: 'dispatched',
      dispatchedAt: expect.any(String),
      shipment: { id: shipmentId, status: 'booked' },
    });

    expect(await levelOf(skuId, packing.id)).toMatchObject({ onHand: 0, reserved: 0 });
    const shipped = await t.prisma.stockMovement.findMany({ where: { skuId, kind: 'ship' } });
    expect(shipped).toMatchObject([
      { binId: packing.id, onHandChange: -4, reservedChange: -4, causeId: orderId },
    ]);
    await expectMovementsToMatchLevels(t, skuId);
    expect(await dispatchedEvents(orderId)).toMatchObject([
      { customerId: customer.id, payload: { orderId, reference, shipmentIds: [shipmentId] } },
    ]);
  });

  it('keeps the goods until the shipment is booked', async () => {
    const { orderId, shipmentId, skuId, packing } = await packedOrder(2);
    const refused = await dispatch(orderId).expect(409);
    expect(refused.body.error.code).toBe('cannot_leave');
    expect((await orderOf(orderId)).status).toBe('packed');
    expect(await levelOf(skuId, packing.id)).toMatchObject({ onHand: 2, reserved: 2 });
    expect(await dispatchedEvents(orderId)).toEqual([]);

    await book(shipmentId);
    await dispatch(orderId).expect(200);
  });

  it('keeps the goods until the label is there', async () => {
    const { orderId, shipmentId, skuId, packing } = await packedOrder(2);
    await book(shipmentId, null);
    const refused = await dispatch(orderId).expect(409);
    expect(refused.body.error.code).toBe('label_not_ready');
    expect(await levelOf(skuId, packing.id)).toMatchObject({ onHand: 2, reserved: 2 });
  });

  it('keeps the goods when the shipment was cancelled, until there is a new one', async () => {
    const { orderId, shipmentId, skuId, packing } = await packedOrder(1);
    await book(shipmentId);
    await customerUser.post(`/api/shipments/${shipmentId}/cancel`).expect(200);
    await dispatch(orderId).expect(409);
    expect(await levelOf(skuId, packing.id)).toMatchObject({ onHand: 1, reserved: 1 });

    const { body } = await staff.post(`/api/orders/${orderId}/shipment`).expect(200);
    await book(body.shipment.id);
    await dispatch(orderId).expect(200);
    const [event] = await dispatchedEvents(orderId);
    expect(event!.payload).toMatchObject({ shipmentIds: [body.shipment.id] });
  });

  it('takes the goods out once, however often it is asked', async () => {
    const { orderId, shipmentId, skuId } = await packedOrder(3);
    await book(shipmentId);
    const answers = await Promise.all([dispatch(orderId), dispatch(orderId), dispatch(orderId)]);
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect(await t.prisma.stockMovement.count({ where: { skuId, kind: 'ship' } })).toBe(1);
    expect(await dispatchedEvents(orderId)).toHaveLength(1);
  });

  it('ships only what was found, and leaves the rest on the shelf to be counted', async () => {
    const { orderId, shipmentId, skuId, binId, packing } = await packedOrder(8, 5);
    await book(shipmentId);
    await dispatch(orderId).expect(200);
    expect(await levelOf(skuId, packing.id)).toMatchObject({ onHand: 0, reserved: 0 });
    expect(await levelOf(skuId, binId)).toMatchObject({ onHand: 5, reserved: 0 });
  });

  it('needs a packed order', async () => {
    const { orderId } = await pickedOrder(t, staff, customer.id, [1]);
    const refused = await dispatch(orderId).expect(409);
    expect(refused.body.error).toMatchObject({
      code: 'order_not_packed',
      details: { status: 'picked' },
    });
  });

  it('gives an order that has left no other shipment', async () => {
    const { orderId, shipmentId } = await packedOrder(1);
    await book(shipmentId);
    await dispatch(orderId).expect(200);
    await customerUser.post(`/api/shipments/${shipmentId}/cancel`).expect(200);
    await staff.post(`/api/orders/${orderId}/shipment`).expect(409);
  });

  it('is work for warehouse staff', async () => {
    const { orderId, shipmentId } = await packedOrder(1);
    await book(shipmentId);
    const url = `/api/orders/${orderId}/dispatch`;
    await customerUser.post(url).expect(403);
    await (await t.as('dispatcher')).post(url).expect(403);
  });
});
