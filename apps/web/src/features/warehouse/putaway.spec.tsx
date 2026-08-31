import type { PutAwayInput, PutawayItem } from '@haulboard/contracts';
import { screen, waitFor } from '@testing-library/react';
import { failure, fakeApi, fakeAuth, person } from '../../../test/fake-api';
import { renderApp } from '../../../test/render-app';
import { warehouseSections as sections } from './sections';

const warehouses = [
  { id: 'warehouse-1', code: 'CHI1', name: 'Chicago' },
  { id: 'warehouse-2', code: 'DEN1', name: 'Denver' },
];
const bin = (code: string, kind: 'dock' | 'storage') => ({
  id: `bin-${code}`,
  code,
  zone: 'A',
  kind,
});
const kettles: PutawayItem = {
  sku: { id: 'sku-1', code: 'KETTLE', name: 'Test kettle' },
  customer: { id: 'customer-1', code: 'TEST', name: 'Test Kitchenware' },
  bin: bin('DOCK-1', 'dock'),
  onHand: 24,
  reserved: 0,
  available: 24,
  suggestion: { bin: bin('A-04', 'storage'), reason: 'empty' },
};

/** The dock of one warehouse. `lostAnswers` says how often it moves the goods in silence. */
function fakeDock({ lostAnswers = 0 } = {}) {
  const state = { items: [kettles], moved: [] as PutAwayInput[] };
  const path = '/api/warehouses/warehouse-1/putaway';
  fakeApi({
    ...fakeAuth(person('warehouse')).routes,
    'GET /api/warehouses': () => ({ body: { items: warehouses, nextCursor: null } }),
    [`GET ${path}`]: () => ({ body: { items: state.items, total: state.items.length } }),
    'GET /api/warehouses/warehouse-1/bins': ({ query }) => {
      const found = query.get('code') === 'B-02' ? [bin('B-02', 'storage')] : [];
      return { body: { items: found, nextCursor: null } };
    },
    [`POST ${path}`]: ({ body }) => {
      const input = body as PutAwayInput;
      const onHand = state.items[0]?.onHand;
      if (input.expectedOnHand !== onHand) {
        return failure(409, 'stock_changed', 'The stock has changed. Look at it again');
      }
      state.moved.push(input);
      const left = onHand - input.quantity;
      state.items = left > 0 ? [{ ...kettles, onHand: left, available: left }] : [];
      if (state.moved.length <= lostAnswers) throw new TypeError('Failed to fetch');
      return { status: 204 };
    },
  });
  return state;
}

describe('putaway', () => {
  beforeEach(() => localStorage.clear());

  const open = async () => {
    localStorage.setItem('haulboard.warehouse', 'warehouse-1');
    const { user } = renderApp({ path: '/putaway', sections });
    await user.click(await screen.findByRole('button', { name: 'Put away KETTLE' }));
    const send = () => user.click(screen.getByRole('button', { name: 'Put away' }));
    return { user, send };
  };

  it('asks once in which warehouse this device is', async () => {
    fakeDock();
    const { user } = renderApp({ path: '/putaway', sections });
    expect(await screen.findByText('Which warehouse do you work in?')).toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Warehouse' }), 'CHI1 Chicago');
    expect(await screen.findByText('KETTLE')).toBeInTheDocument();
    expect(localStorage.getItem('haulboard.warehouse')).toBe('warehouse-1');
  });

  it('takes the suggested shelf without asking for it', async () => {
    const state = fakeDock();
    const { send } = await open();
    expect(screen.getByLabelText('Shelf')).toHaveValue('A-04');
    await send();
    expect(await screen.findByText('24 of KETTLE put on A-04')).toBeInTheDocument();
    expect(await screen.findByText('The dock is empty')).toBeInTheDocument();
    expect(state.moved).toEqual([
      {
        skuId: 'sku-1',
        fromBinId: 'bin-DOCK-1',
        toBinId: 'bin-A-04',
        quantity: 24,
        expectedOnHand: 24,
      },
    ]);
  });

  it('takes a part to the shelf that somebody scans', async () => {
    const state = fakeDock();
    const { user, send } = await open();
    const shelf = screen.getByLabelText('Shelf');
    await user.clear(screen.getByLabelText('Units'));
    await user.type(screen.getByLabelText('Units'), '10');
    // A scanner types wherever the cursor is.
    await user.click(shelf);
    await user.keyboard('x-99');
    await send();
    expect(await screen.findByText('There is no shelf X-99 in this warehouse')).toBeInTheDocument();
    expect(state.moved).toEqual([]);

    expect(shelf).toHaveFocus();
    await user.keyboard('b-02');
    await send();
    expect(await screen.findByText('10 of KETTLE put on B-02')).toBeInTheDocument();
    expect(state.moved).toMatchObject([{ toBinId: 'bin-B-02', quantity: 10 }]);
  });

  it('does not move the goods twice when the answer got lost', async () => {
    const state = fakeDock({ lostAnswers: 1 });
    const { user, send } = await open();
    await user.clear(screen.getByLabelText('Units'));
    await user.type(screen.getByLabelText('Units'), '10');
    await send();
    expect(await screen.findByText(/^Could not reach the server/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('14')).toBeInTheDocument());

    await send();
    expect(await screen.findByText(/^The stock has changed/)).toBeInTheDocument();
    expect(state.moved).toHaveLength(1);
  });
});
