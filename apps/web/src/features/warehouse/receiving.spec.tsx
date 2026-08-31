import type {
  ArriveReceiptInput,
  CountReceiptInput,
  ReceiptDetail,
  ReceiptLine,
  Role,
} from '@haulboard/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import { failure, fakeApi, fakeAuth, person } from '../../../test/fake-api';
import { renderApp } from '../../../test/render-app';
import { warehouseSections as sections } from './sections';

const dock = { id: 'dock-2', code: 'DOCK-2', zone: 'DOCK', kind: 'dock' as const };
const line = (code: string, expected: number, counted: number | null = null): ReceiptLine => ({
  sku: { id: `sku-${code}`, code, name: `Test ${code.toLowerCase()}` },
  expectedQuantity: expected,
  countedQuantity: counted,
  difference: counted === null ? null : counted - expected,
});
const receipt = (changes: Partial<ReceiptDetail> = {}): ReceiptDetail => ({
  id: 'receipt-1',
  reference: 'RCV-00000001',
  customer: { id: 'customer-1', code: 'TEST', name: 'Test Kitchenware' },
  customerRef: 'PO-7',
  warehouse: { id: 'warehouse-1', code: 'CHI1', name: 'Chicago' },
  status: 'arrived',
  expectedOn: '2026-08-31',
  arrivedAt: '2026-08-31T14:00:00.000Z',
  completedAt: null,
  createdAt: '2026-08-28T14:00:00.000Z',
  dockBin: dock,
  lines: [line('MUG', 40), line('PAN', 25)],
  ...changes,
});

/** The API for one receipt. Like the real one, it refuses a count that would hide another. */
function fakeReceipt(role: Role, start: Partial<ReceiptDetail> = {}) {
  const state = { receipt: receipt(start), sent: [] as CountReceiptInput[] };
  const path = '/api/receipts/receipt-1';
  const update = (changes: Partial<ReceiptDetail>) => {
    state.receipt = { ...state.receipt, ...changes };
    return { body: state.receipt };
  };
  fakeApi({
    ...fakeAuth(person(role)).routes,
    'GET /api/warehouses': () => ({ body: { items: [state.receipt.warehouse], nextCursor: null } }),
    'GET /api/receipts': () => ({ body: { items: [state.receipt], nextCursor: null } }),
    [`GET ${path}`]: () => ({ body: state.receipt }),
    'GET /api/warehouses/warehouse-1/bins': () => ({
      body: { items: [dock, { ...dock, id: 'dock-1', code: 'DOCK-1' }], nextCursor: null },
    }),
    'GET /api/skus': ({ query }) => {
      const code = query.get('code');
      const lids = [line('LID-28', 0).sku, line('LID-20', 0).sku];
      const items = code ? lids.filter((sku) => sku.code === code) : lids;
      return { body: { items, nextCursor: null } };
    },
    [`POST ${path}/arrive`]: ({ body }) => {
      const { dockBinId } = body as ArriveReceiptInput;
      return update({ status: 'arrived', dockBin: { ...dock, id: dockBinId, code: 'DOCK-1' } });
    },
    [`POST ${path}/counts`]: ({ body }) => {
      const input = body as CountReceiptInput;
      state.sent.push(input);
      const { lines } = state.receipt;
      const current = (skuId: string) =>
        lines.find(({ sku }) => sku.id === skuId)?.countedQuantity ?? null;
      const changed = input.lines.filter((one) => current(one.skuId) !== one.previousCount);
      if (changed.length > 0) {
        return failure(409, 'count_changed', 'Somebody else has counted this too', changed);
      }
      const added = input.lines
        .filter(({ skuId }) => !lines.some(({ sku }) => sku.id === skuId))
        .map(({ skuId }) => line(skuId.replace('sku-', ''), 0));
      return update({
        status: 'counting',
        lines: [...lines, ...added].map((one) => {
          const counted = input.lines.find(({ skuId }) => skuId === one.sku.id);
          return counted ? line(one.sku.code, one.expectedQuantity, counted.countedQuantity) : one;
        }),
      });
    },
    [`POST ${path}/complete`]: () => update({ status: 'completed' }),
  });
  return state;
}

const open = () => renderApp({ path: '/receiving/receipt-1', sections });
const button = (name: string) => screen.findByRole('button', { name });

describe('receiving', () => {
  it('leads from the list to the goods that arrive', async () => {
    fakeReceipt('warehouse', { status: 'expected', dockBin: null });
    const { user } = renderApp({ path: '/receiving', sections });
    const link = await screen.findByRole('link', { name: 'RCV-00000001' });
    expect(link.closest('tr')).toHaveTextContent('PO-7CHI1Aug 31, 2026');
    await user.click(link);

    const arrived = await button('Goods have arrived');
    expect(screen.getByText('MUG').closest('tr')).toHaveTextContent(/40$/);
    await user.click(arrived);
    await user.selectOptions(await screen.findByLabelText('Dock'), 'DOCK-1');
    await user.click(await button('Save dock'));
    expect(await screen.findByRole('heading', { name: 'Count the goods' })).toBeInTheDocument();
    expect(screen.getByText('DOCK-1')).toBeInTheDocument();
  });

  it('saves what was counted, and nothing else', async () => {
    const state = fakeReceipt('warehouse');
    const { user } = open();
    await user.type(await screen.findByLabelText('MUG, Test mug'), '38');
    await user.click(await button('Save counts'));
    expect(await screen.findByText('Counts saved')).toBeInTheDocument();
    expect(state.sent).toEqual([
      { lines: [{ skuId: 'sku-MUG', countedQuantity: 38, previousCount: null }] },
    ]);

    const again = screen.getByLabelText('MUG, Test mug');
    expect(again).toHaveValue(38);
    await user.clear(again);
    await user.type(again, '40');
    await user.click(await button('Save counts'));
    await waitFor(() => expect(state.sent).toHaveLength(2));
    expect(state.sent[1]?.lines).toEqual([
      { skuId: 'sku-MUG', countedQuantity: 40, previousCount: 38 },
    ]);
  });

  it('keeps both numbers when two people count the same item', async () => {
    const state = fakeReceipt('warehouse');
    const { user } = open();
    await user.type(await screen.findByLabelText('MUG, Test mug'), '20');
    await user.type(screen.getByLabelText('PAN, Test pan'), '25');
    state.receipt = receipt({ status: 'counting', lines: [line('MUG', 40, 18), line('PAN', 25)] });
    await user.click(await button('Save counts'));

    expect(await screen.findByText(/^You entered 20, but somebody else/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('MUG, Test mug')).toHaveValue(18));
    // The whole form was refused, so the other count waits here for the next try.
    expect(screen.getByLabelText('PAN, Test pan')).toHaveValue(25);
  });

  it('leaves alone what is typed when another count arrives', async () => {
    const state = fakeReceipt('warehouse');
    const { user } = open();
    await user.type(await screen.findByLabelText('MUG, Test mug'), '20');
    state.receipt = receipt({ status: 'counting', lines: [line('MUG', 40, 18), line('PAN', 25)] });
    await user.click(await button('Add an item'));
    await user.type(screen.getByLabelText('Item code'), 'LID-28');
    await user.type(screen.getByLabelText('Counted'), '3');
    await user.click(await button('Add item'));
    expect(await screen.findByLabelText('LID-28, Test lid-28')).toHaveValue(3);
    const mugs = screen.getByLabelText('MUG, Test mug');
    expect(mugs).toHaveValue(20);

    // Not even an empty field fills up while somebody works in it.
    await user.clear(mugs);
    expect(mugs).toHaveValue(null);
    await user.type(mugs, '38');
    await user.click(await button('Complete receipt'));
    expect(await screen.findByText(/^You entered 38, but somebody else/)).toBeInTheDocument();
    expect(state.sent.at(-1)?.lines).toEqual([
      { skuId: 'sku-MUG', countedQuantity: 38, previousCount: null },
    ]);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('saves the counts before it completes, and names the differences', async () => {
    const state = fakeReceipt('warehouse');
    const { user } = open();
    await user.type(await screen.findByLabelText('MUG, Test mug'), '38');
    await user.click(await button('Complete receipt'));
    let dialog = within(
      await screen.findByRole('dialog', { name: 'Some items are not counted yet' }),
    );
    expect(dialog.getByText('PAN, Test pan')).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Go on counting' }));

    await user.type(screen.getByLabelText('PAN, Test pan'), '25');
    await user.click(await button('Complete receipt'));
    dialog = within(await screen.findByRole('dialog', { name: 'Complete RCV-00000001?' }));
    expect(dialog.getByText('MUG: 38 came, 2 missing')).toBeInTheDocument();
    expect(state.receipt.status).toBe('counting');
    await user.click(dialog.getByRole('button', { name: 'Complete receipt' }));

    expect(await screen.findByRole('link', { name: 'Go to putaway' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('MUG').closest('tr')).toHaveTextContent('4038-2');
  });

  it('adds an item that nobody announced', async () => {
    const state = fakeReceipt('warehouse');
    const { user } = open();
    await user.click(await button('Add an item'));
    const code = screen.getByLabelText('Item code');
    await user.type(code, 'LID');
    await user.type(screen.getByLabelText('Counted'), '3');
    await user.click(await button('Add item'));
    expect(
      await screen.findByText('Test Kitchenware has no item LID. Did you mean LID-28 or LID-20?'),
    ).toBeInTheDocument();

    // The code that nobody knows is selected, so the next scan replaces it.
    expect(code).toHaveFocus();
    await user.keyboard('LID-28');
    await user.click(await button('Add item'));
    expect(await screen.findByLabelText('LID-28, Test lid-28')).toHaveValue(3);
    expect(state.sent).toEqual([
      { lines: [{ skuId: 'sku-LID-28', countedQuantity: 3, previousCount: null }] },
    ]);
  });

  it('only shows a dispatcher how it goes', async () => {
    fakeReceipt('dispatcher', { lines: [line('MUG', 40, 38)] });
    open();
    expect((await screen.findByText('MUG')).closest('tr')).toHaveTextContent('4038-2');
    expect(screen.queryByRole('button', { name: 'Complete receipt' })).not.toBeInTheDocument();
  });
});
