import type { OrderDetail, PackOrderInput } from '@haulboard/contracts';
import { screen, within } from '@testing-library/react';
import { failure, fakeApi, fakeAuth, person } from '../../../test/fake-api';
import { renderApp } from '../../../test/render-app';
import { warehouseSections as sections } from './sections';

const mug = { id: 'sku-mug', code: 'MUG', name: 'Test mug' };
const pan = { id: 'sku-pan', code: 'PAN', name: 'Test pan' };
const picked: OrderDetail = {
  id: 'order-1',
  reference: 'ORD-00000001',
  customer: { id: 'customer-1', code: 'TEST', name: 'Test Kitchenware' },
  customerRef: 'PO-7',
  warehouse: { id: 'warehouse-1', code: 'CHI1', name: 'Chicago' },
  status: 'picked',
  serviceLevel: 'express',
  shipTo: {
    name: 'Test Shop',
    line1: '1 Test Street',
    city: 'Madison',
    region: 'WI',
    postalCode: '53703',
    country: 'US',
  },
  allocatedAt: '2026-08-31T14:00:00.000Z',
  pickedAt: '2026-08-31T15:00:00.000Z',
  packedAt: null,
  dispatchedAt: null,
  cancelledAt: null,
  createdAt: '2026-08-31T13:00:00.000Z',
  lines: [
    { sku: mug, quantity: 6, pickedQuantity: 6 },
    { sku: pan, quantity: 3, pickedQuantity: 2 },
  ],
  picks: [
    {
      id: 'pick-1',
      sku: mug,
      bin: { id: 'bin-1', code: 'A-01', zone: 'A', kind: 'storage' },
      quantity: 6,
      status: 'done',
      pickedQuantity: 6,
      packingBin: { id: 'bin-2', code: 'PACK-1', zone: 'PACK', kind: 'packing' },
    },
  ],
  packages: [],
  shipment: null,
};
const shipment = { id: 'shipment-1', reference: 'HB-TEST-1', status: 'created' as const };
const packed: OrderDetail = {
  ...picked,
  status: 'packed',
  packedAt: '2026-08-31T16:00:00.000Z',
  packages: [
    {
      id: 'package-1',
      number: 1,
      weightGrams: 2500,
      lengthMm: 400,
      widthMm: 300,
      heightMm: 200,
      lines: [
        { sku: mug, quantity: 6 },
        { sku: pan, quantity: 2 },
      ],
    },
  ],
  shipment,
};

/** The API for one order. The label comes after the first try to send it out. */
function fakeOrder(start: OrderDetail = picked) {
  const state = {
    order: start,
    listed: [] as (string | null)[],
    sent: [] as PackOrderInput[],
    tries: 0,
  };
  const update = (order: OrderDetail) => {
    state.order = order;
    return { body: order };
  };
  fakeApi({
    ...fakeAuth(person('warehouse')).routes,
    'GET /api/warehouses': () => ({ body: { items: [start.warehouse], nextCursor: null } }),
    'GET /api/orders': ({ query }) => {
      state.listed.push(query.get('status'));
      return { body: { items: [state.order], nextCursor: null } };
    },
    'GET /api/orders/order-1': () => ({ body: state.order }),
    'POST /api/orders/order-1/pack': ({ body }) => {
      state.sent.push(body as PackOrderInput);
      return update(packed);
    },
    'POST /api/orders/order-1/shipment': () => update({ ...packed, shipment }),
    'POST /api/orders/order-1/dispatch': () => {
      state.tries += 1;
      if (state.tries === 1) return failure(409, 'label_not_ready', 'The label is not ready yet');
      const dispatchedAt = '2026-08-31T18:00:00.000Z';
      return update({ ...state.order, status: 'dispatched', dispatchedAt });
    },
  });
  return state;
}

const button = (name: string) => screen.findByRole('button', { name });
const openOrder = (order?: OrderDetail) => {
  const state = fakeOrder(order);
  return { state, ...renderApp({ path: '/packing/order-1', sections }) };
};

describe('packing', () => {
  beforeEach(() => localStorage.clear());

  /** The fields of one package, by the text next to them. */
  const inPackage = (number: number) =>
    within(screen.getByRole('region', { name: `Package ${number}` }));

  it('leads from the picked orders to one of them', async () => {
    const state = fakeOrder();
    const { user } = renderApp({ path: '/packing', sections });
    await user.click(await screen.findByRole('link', { name: 'ORD-00000001' }));
    expect(state.listed).toEqual(['picked']);
    expect(await screen.findByText('The goods are at PACK-1.')).toBeInTheDocument();
  });

  it('puts everything in one package unless somebody says otherwise', async () => {
    const { state, user } = openOrder();
    await button('Everything is packed');
    const first = inPackage(1);
    expect(first.getByLabelText('PAN, Test pan')).toHaveAccessibleDescription(
      '2 picked, 3 ordered',
    );
    await user.type(first.getByLabelText('Weight in kg'), '2.5');
    await user.type(first.getByLabelText('Length in cm'), '40');
    await user.type(first.getByLabelText('Width in cm'), '30');
    await user.type(first.getByLabelText('Height in cm'), '20.5');
    await user.click(await button('Everything is packed'));

    expect(await screen.findByRole('link', { name: 'HB-TEST-1' })).toBeInTheDocument();
    expect(screen.getByText('ORD-00000001 is packed')).toBeInTheDocument();
    expect(state.sent).toEqual([
      {
        packages: [
          {
            weightGrams: 2500,
            lengthMm: 400,
            widthMm: 300,
            heightMm: 205,
            lines: [
              { skuId: 'sku-mug', quantity: 6 },
              { skuId: 'sku-pan', quantity: 2 },
            ],
          },
        ],
      },
    ]);
  });

  it('names what is missing or too much before anything is sent', async () => {
    const { state, user } = openOrder();
    const send = await button('Everything is packed');
    const mugs = inPackage(1).getByLabelText('MUG, Test mug');
    await user.clear(mugs);
    await user.type(mugs, '4');
    expect(screen.getByText('MUG: 6 picked, 4 packed')).toBeInTheDocument();
    expect(send).toBeDisabled();

    await user.click(await button('Add a package'));
    expect(screen.getByText('Package 2 is empty')).toBeInTheDocument();
    await user.type(inPackage(2).getByLabelText('MUG, Test mug'), '2');
    expect(screen.queryByText(/^MUG: /)).not.toBeInTheDocument();
    expect(screen.queryByText(/is empty$/)).not.toBeInTheDocument();
    expect(send).toBeEnabled();

    await user.click(await button('Remove package 2'));
    expect(screen.getByText('MUG: 6 picked, 4 packed')).toBeInTheDocument();
    expect(state.sent).toEqual([]);
  });

  it('waits until the shipment is booked', async () => {
    openOrder(packed);
    expect(await screen.findByText(/^A dispatcher still has to book this/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Packages have left' })).not.toBeInTheDocument();
  });

  it('says why packages cannot leave yet, and lets somebody try again', async () => {
    const { state, user } = openOrder({ ...packed, shipment: { ...shipment, status: 'booked' } });
    await user.click(await button('Packages have left'));
    await user.click(await button('Yes, they have left'));
    expect(await screen.findByText('The label is not ready yet')).toBeInTheDocument();

    await user.click(await button('Yes, they have left'));
    expect(await screen.findByText('ORD-00000001 is dispatched')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(state.tries).toBe(2);
  });

  it('makes a new shipment when the first one is cancelled', async () => {
    const { user } = openOrder({ ...packed, shipment: { ...shipment, status: 'cancelled' } });
    await user.click(await button('Make a new shipment'));
    expect(await screen.findByText(/^A dispatcher still has to book this/)).toBeInTheDocument();
  });
});
