import type { CreateOrderRequest, OrderDetail } from '@haulboard/contracts';
import { createTestApp, type TestApp, type TestClient } from '../support/app';
import { allocatedOrder, createSku, warehouseInput } from './fixtures';

describe('packing', () => {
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

  /** An order with these quantities, of which somebody picked what was found. */
  async function pickedOrder(
    quantities: number[],
    {
      found = quantities,
      customerId = customer.id,
      ...overrides
    }: Partial<CreateOrderRequest> & { found?: number[] } = {},
  ) {
    const order = await allocatedOrder(t, staff, customerId, quantities, overrides);
    for (const _ of quantities) {
      const next = await staff.post(`/api/warehouses/${order.warehouseId}/picks/next`).expect(200);
      const { id, sku } = next.body.task;
      const index = order.lines.findIndex(({ skuId }) => skuId === sku.id);
      const body = { pickedQuantity: found[index], packingBinId: order.packing.id };
      await staff.post(`/api/picks/${id}/confirm`, body).expect(200);
    }
    return { ...order, skuIds: order.lines.map(({ skuId }) => skuId) };
  }

  const size = { weightGrams: 900, lengthMm: 300, widthMm: 200, heightMm: 150 };
  /** A package with these units, by item. */
  const box = (units: Record<string, number>) => ({
    ...size,
    lines: Object.entries(units).map(([skuId, quantity]) => ({ skuId, quantity })),
  });
  const pack = (orderId: string, ...packages: ReturnType<typeof box>[]) =>
    staff.post(`/api/orders/${orderId}/pack`, { packages });
  const orderOf = async (id: string): Promise<OrderDetail> =>
    (await staff.get(`/api/orders/${id}`).expect(200)).body;
  const packedEvents = (id: string) =>
    t.prisma.outboxEvent.findMany({ where: { type: 'order.packed', aggregateId: id } });

  it('puts what was picked into packages and creates the shipment', async () => {
    const { orderId, reference, skuIds, packing } = await pickedOrder([4, 1], {
      serviceLevel: 'express',
    });
    const [books, lamp] = skuIds as [string, string];
    const heavy = { ...box({ [books]: 1, [lamp]: 1 }), weightGrams: 2500 };
    const { body } = await pack(orderId, box({ [books]: 3 }), heavy).expect(200);

    expect(body).toMatchObject({
      status: 'packed',
      packedAt: expect.any(String),
      packages: [
        { ...size, number: 1, lines: [{ sku: { id: books }, quantity: 3 }] },
        { number: 2, weightGrams: 2500 },
      ],
      shipment: { reference: expect.stringMatching(/^SHP-/), status: 'created' },
    });
    expect(body.packages[1].lines).toHaveLength(2);

    const shipment = (await customerUser.get(`/api/shipments/${body.shipment.id}`).expect(200))
      .body;
    expect(shipment).toMatchObject({
      customer: { id: customer.id },
      customerRef: reference,
      serviceLevel: 'express',
      origin: warehouseInput().address,
      destination: { name: 'Ada Reader' },
    });
    const parcels = shipment.parcels.map((parcel: { description: string; weightGrams: number }) => [
      parcel.description,
      parcel.weightGrams,
    ]);
    expect(parcels.sort()).toEqual([
      [`${reference}, 1 of 2`, 900],
      [`${reference}, 2 of 2`, 2500],
    ]);

    const [event, ...others] = await packedEvents(orderId);
    expect(others).toEqual([]);
    expect(event).toMatchObject({
      customerId: customer.id,
      payload: { orderId, reference, packageIds: expect.any(Array) },
    });
    // The goods are still here, and still promised to this order.
    const levels = await t.prisma.stockLevel.findMany({ where: { binId: packing.id } });
    expect(levels.map(({ onHand, reserved }) => onHand - reserved)).toEqual([0, 0]);
    expect(levels.reduce((sum, { onHand }) => sum + onHand, 0)).toBe(5);
  });

  it('gives the shipment the number that the customer uses', async () => {
    const { orderId, skuIds } = await pickedOrder([1], { customerRef: 'SHOP-1007' });
    const { body } = await pack(orderId, box({ [skuIds[0]!]: 1 })).expect(200);
    const shipment = await customerUser.get(`/api/shipments/${body.shipment.id}`).expect(200);
    expect(shipment.body.customerRef).toBe('SHOP-1007');
  });

  it('takes exactly what was picked, and says what differs', async () => {
    const { orderId, skuIds } = await pickedOrder([4, 2], { found: [3, 2] });
    const [short, full] = skuIds as [string, string];
    const { id: other } = await createSku(t, customer.id);

    const wrong = await pack(orderId, box({ [short]: 4, [other]: 1 })).expect(422);
    expect(wrong.body.error.details).toHaveLength(3);
    expect(wrong.body.error.details).toEqual(
      expect.arrayContaining([
        { skuId: short, picked: 3, packed: 4 },
        { skuId: full, picked: 2, packed: 0 },
        { skuId: other, picked: 0, packed: 1 },
      ]),
    );
    expect(await orderOf(orderId)).toMatchObject({
      status: 'picked',
      packages: [],
      shipment: null,
    });

    await pack(orderId, box({ [short]: 3, [full]: 2 })).expect(200);
  });

  it('packs an order once', async () => {
    const { orderId, reference, skuIds } = await pickedOrder([2]);
    const packages = box({ [skuIds[0]!]: 2 });
    const answers = await Promise.all([pack(orderId, packages), pack(orderId, packages)]);
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
    const refused = await pack(orderId, packages).expect(409);
    expect(refused.body.error).toMatchObject({
      code: 'order_not_picked',
      details: { status: 'packed' },
    });
    expect(await t.prisma.shipment.count({ where: { customerRef: reference } })).toBe(1);
    expect(await packedEvents(orderId)).toHaveLength(1);
  });

  it('waits until everything is picked', async () => {
    const { orderId, lines } = await allocatedOrder(t, staff, customer.id, [2]);
    const refused = await pack(orderId, box({ [lines[0]!.skuId]: 2 })).expect(409);
    expect(refused.body.error.details).toEqual({ status: 'allocated' });
  });

  it('packs nothing for an account that was suspended in the meantime', async () => {
    const { id: customerId } = await t.createCustomer();
    const { orderId, skuIds } = await pickedOrder([1], { customerId });
    const admin = await t.as('admin');
    await admin.post(`/api/customers/${customerId}/suspend`, { reason: 'Unpaid' }).expect(200);

    const refused = await pack(orderId, box({ [skuIds[0]!]: 1 })).expect(409);
    expect(refused.body.error.code).toBe('customer_not_active');
    expect(await orderOf(orderId)).toMatchObject({ status: 'picked', packages: [] });

    await admin.post(`/api/customers/${customerId}/reactivate`).expect(200);
    await pack(orderId, box({ [skuIds[0]!]: 1 })).expect(200);
  });

  it('gives the packages a new shipment after a cancellation, once', async () => {
    const { orderId, skuIds } = await pickedOrder([3]);
    const [skuId] = skuIds as [string];
    const packed = await pack(orderId, box({ [skuId]: 1 }), box({ [skuId]: 2 })).expect(200);
    const { shipment: first, packages } = packed.body as OrderDetail;
    const again = () => staff.post(`/api/orders/${orderId}/shipment`);

    const refused = await again().expect(409);
    expect(refused.body.error.code).toBe('shipment_not_cancelled');

    await customerUser.post(`/api/shipments/${first!.id}/cancel`).expect(200);
    expect((await orderOf(orderId)).shipment).toEqual({ ...first, status: 'cancelled' });

    const answers = await Promise.all([again(), again()]);
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
    const order = await orderOf(orderId);
    expect(order).toMatchObject({ status: 'packed', packages });
    expect(order.shipment).toMatchObject({ status: 'created' });
    expect(order.shipment!.id).not.toBe(first!.id);
    expect(await t.prisma.parcel.count({ where: { shipmentId: order.shipment!.id } })).toBe(2);
  });

  it('is work for warehouse staff, and the customer sees the result', async () => {
    const { orderId, skuIds } = await pickedOrder([1]);
    const packages = box({ [skuIds[0]!]: 1 });
    const body = { packages: [packages] };
    await customerUser.post(`/api/orders/${orderId}/pack`, body).expect(403);
    await (await t.as('dispatcher')).post(`/api/orders/${orderId}/pack`, body).expect(403);
    await pack(orderId, packages).expect(200);
    await customerUser.post(`/api/orders/${orderId}/shipment`).expect(403);

    const seen = await customerUser.get(`/api/orders/${orderId}`).expect(200);
    expect(seen.body).toMatchObject({ packages: [{ number: 1 }], shipment: { status: 'created' } });
    const stranger = await t.as('customer', (await t.createCustomer()).id);
    await stranger.get(`/api/orders/${orderId}`).expect(404);
  });
});
