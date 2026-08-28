import type { Role, SkuStock, StockMovementView } from '@haulboard/contracts';
import { screen, waitFor } from '@testing-library/react';
import { fakeApi, fakeAuth, person } from '../../../test/fake-api';
import { renderApp } from '../../../test/render-app';
import { movementsToCsv } from './movements';
import { warehouseSections as sections } from './sections';

const warehouse = { id: 'warehouse-1', code: 'CHI1', name: 'Chicago' };
const shelf = { id: 'bin-1', code: 'A-01', zone: 'A', kind: 'storage' as const };
const totals = { onHand: 1240, reserved: 40, available: 1200 };
const sku = {
  id: 'sku-1',
  customerId: 'customer-1',
  code: 'MUG',
  name: 'Test mug',
  createdAt: '2026-08-20T12:00:00.000Z',
};
const movement = (changes: Partial<StockMovementView> = {}): StockMovementView => ({
  id: '7',
  kind: 'receive',
  sku: { id: 'sku-1', code: 'MUG', name: 'Test mug' },
  bin: shelf,
  onHandChange: 1240,
  reservedChange: 0,
  cause: { type: 'receipt', id: 'receipt-1' },
  reason: null,
  createdAt: '2026-08-20T12:00:00.000Z',
  ...changes,
});

function fakeStock(role: Role) {
  const place = { warehouse, ...totals };
  const stock: SkuStock = {
    sku,
    ...totals,
    warehouses: [role === 'customer' ? place : { ...place, bins: [{ bin: shelf, ...totals }] }],
  };
  return fakeApi({
    ...fakeAuth(person(role)).routes,
    'GET /api/warehouses': () => ({ body: { items: [warehouse], nextCursor: null } }),
    'GET /api/skus': () => ({ body: { items: [sku], nextCursor: null } }),
    'GET /api/skus/sku-1/stock': () => ({ body: stock }),
    'GET /api/warehouses/warehouse-1/movements': () => ({
      body: {
        items: [
          movement({ id: '8', kind: 'adjust', cause: null, reason: 'Broken', onHandChange: -3 }),
          movement(),
        ],
      },
    }),
  });
}

describe('stock', () => {
  it('shows staff the bins of an item, and what happened to it', async () => {
    fakeStock('dispatcher');
    const { user } = renderApp({ path: '/stock', sections });
    await user.click(await screen.findByRole('link', { name: 'MUG' }));
    expect(await screen.findByRole('heading', { name: 'MUG', level: 1 })).toBeInTheDocument();
    const place = (await screen.findByRole('rowheader', { name: 'A-01' })).closest('tr');
    expect(place).toHaveTextContent('A-01CHI11,200401,240');

    expect((await screen.findByText('Adjusted: Broken')).closest('tr')).toHaveTextContent('-3');
    expect(screen.getByRole('link', { name: 'Received' })).toHaveAttribute(
      'href',
      '/receiving/receipt-1',
    );
  });

  it('shows customers how much is in which warehouse', async () => {
    const calls = fakeStock('customer');
    renderApp({ path: '/stock/sku-1', sections });
    const place = (await screen.findByRole('rowheader', { name: 'CHI1' })).closest('tr');
    expect(place).toHaveTextContent('CHI11,200401,240');
    expect(screen.queryByRole('heading', { name: 'Movements' })).not.toBeInTheDocument();
    expect(calls).not.toContain('GET /api/warehouses/warehouse-1/movements');
  });
});

describe('the export of movements', () => {
  afterEach(() => jest.restoreAllMocks());

  it('saves a file with the name of the warehouse', async () => {
    fakeStock('warehouse');
    // jsdom has no files to link to, and does not follow links.
    Object.assign(URL, { createObjectURL: () => 'blob:test', revokeObjectURL: () => undefined });
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockReturnValue();
    const { user } = renderApp({ path: '/movements', sections });
    await user.click(await screen.findByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    const [link] = click.mock.contexts as HTMLAnchorElement[];
    expect(link?.download).toBe('movements-CHI1.csv');
  });

  it('writes one row for each movement, and nothing that a spreadsheet would run', () => {
    const csv = movementsToCsv([
      movement({ sku: { id: 'sku-2', code: '=1+1', name: 'Bowl, "large"' } }),
      movement({ kind: 'adjust', cause: null, reason: '-3 broken', onHandChange: -3 }),
    ]);
    expect(csv.split('\r\n')).toEqual([
      'Time,What,Item,Name,Bin,On hand,Reserved,Because of,Id,Reason',
      `2026-08-20T12:00:00.000Z,Received,'=1+1,"Bowl, ""large""",A-01,1240,0,receipt,receipt-1,`,
      "2026-08-20T12:00:00.000Z,Adjusted,MUG,Test mug,A-01,-3,0,,,'-3 broken",
      '',
    ]);
  });
});
