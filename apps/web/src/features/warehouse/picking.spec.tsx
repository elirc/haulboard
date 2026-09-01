import type { ConfirmPickInput, PickTask } from '@haulboard/contracts';
import { screen, within } from '@testing-library/react';
import { failure, fakeApi, fakeAuth, person } from '../../../test/fake-api';
import { renderApp } from '../../../test/render-app';
import { warehouseSections as sections } from './sections';

const bin = (code: string, kind: 'packing' | 'storage') => ({
  id: `bin-${code}`,
  code,
  zone: 'A',
  kind,
});
const task = (code: string, shelf: string, quantity: number): PickTask => ({
  id: `pick-${code}`,
  order: { id: 'order-1', reference: 'ORD-00000001' },
  sku: { id: `sku-${code}`, code, name: `Test ${code.toLowerCase()}` },
  bin: bin(shelf, 'storage'),
  quantity,
  status: 'claimed',
  pickedQuantity: null,
  packingBin: null,
});

interface FakeRound {
  tables?: string[];
  /** So often a task is confirmed, but nobody hears of it. */
  lostAnswers?: number;
}

/** Two stops of one picker. Like the real API, it gives out the first one until it is done. */
function fakeRound({ tables = ['PACK-1'], lostAnswers = 0 }: FakeRound = {}) {
  const tasks = [task('MUG', 'A-01', 6), task('PAN', 'A-03', 3)];
  const state = { done: 0, sent: [] as ConfirmPickInput[] };
  const confirm = (one: PickTask) => (request: { body: unknown }) => {
    state.sent.push(request.body as ConfirmPickInput);
    state.done = tasks.indexOf(one) + 1;
    if (state.sent.length <= lostAnswers) throw new TypeError('Failed to fetch');
    const { pickedQuantity } = request.body as ConfirmPickInput;
    return { body: { ...one, status: 'done', pickedQuantity } };
  };
  const calls = fakeApi({
    ...fakeAuth(person('warehouse')).routes,
    'GET /api/warehouses': () => ({
      body: { items: [{ id: 'warehouse-1', code: 'CHI1', name: 'Chicago' }], nextCursor: null },
    }),
    'GET /api/warehouses/warehouse-1/bins': () => ({
      body: { items: tables.map((code) => bin(code, 'packing')), nextCursor: null },
    }),
    'POST /api/warehouses/warehouse-1/picks/next': () => ({
      body: { task: tasks[state.done] ?? null },
    }),
    'POST /api/picks/pick-MUG/confirm': confirm(tasks[0]!),
    'POST /api/picks/pick-PAN/confirm': confirm(tasks[1]!),
    'POST /api/picks/pick-MUG/put-back': () =>
      failure(409, 'not_your_task', 'You do not have this task. Ask for your next one'),
  });
  return { state, calls };
}

const button = (name: string) => screen.findByRole('button', { name });
const shelf = (name: string) => screen.findByRole('heading', { name });

async function start() {
  const { user } = renderApp({ path: '/picking', sections });
  await user.click(await button('Get the next task'));
  await shelf('A-01');
  const pick = async (quantity: string) => {
    await user.clear(screen.getByLabelText('Picked'));
    await user.type(screen.getByLabelText('Picked'), quantity);
    await user.click(await button('Done'));
  };
  return { user, pick };
}

describe('picking', () => {
  beforeEach(() => localStorage.clear());

  it('takes no task away from the others before somebody asks', async () => {
    const { calls } = fakeRound();
    const { user } = renderApp({ path: '/picking', sections });
    const ask = await button('Get the next task');
    expect(calls.filter((call) => call.startsWith('POST'))).toEqual([]);
    await user.click(ask);
    expect(await shelf('A-01')).toBeInTheDocument();
  });

  it('leads from one shelf to the next until nothing is left', async () => {
    const { state } = fakeRound();
    const { user } = await start();
    await user.click(await button('Done'));
    expect(await shelf('A-03')).toBeInTheDocument();
    expect(screen.getByText('6 of MUG picked')).toBeInTheDocument();
    expect(screen.getByLabelText('Picked')).toHaveValue(3);

    await user.click(await button('Done'));
    expect(await screen.findByText('Nothing left to pick')).toBeInTheDocument();
    expect(state.sent).toEqual([
      { pickedQuantity: 6, packingBinId: 'bin-PACK-1' },
      { pickedQuantity: 3, packingBinId: 'bin-PACK-1' },
    ]);
  });

  it('asks before the order goes on without something', async () => {
    const { state } = fakeRound();
    const { user, pick } = await start();
    await pick('4');
    const dialog = within(await screen.findByRole('dialog', { name: 'Only 4 of 6?' }));
    await user.click(dialog.getByRole('button', { name: 'Look again' }));
    expect(state.sent).toEqual([]);

    await pick('0');
    expect(await screen.findByRole('dialog', { name: 'None of the 6?' })).toBeInTheDocument();
    await user.click(await button('Yes, that is all'));
    expect(await shelf('A-03')).toBeInTheDocument();
    // Nothing was brought anywhere.
    expect(state.sent).toEqual([{ pickedQuantity: 0 }]);
  });

  it('can say the same again when the answer got lost', async () => {
    const { state } = fakeRound({ lostAnswers: 1 });
    const { user } = await start();
    await user.click(await button('Done'));
    expect(await screen.findByText(/^Could not reach the server/)).toBeInTheDocument();
    await user.click(await button('Done'));
    expect(await shelf('A-03')).toBeInTheDocument();
    expect(state.sent[1]).toEqual(state.sent[0]);
  });

  it('remembers the packing table for the rest of the round', async () => {
    fakeRound({ tables: ['PACK-1', 'PACK-2'] });
    const { user } = await start();
    expect(screen.getByLabelText('Bring them to')).toHaveValue('');
    await user.selectOptions(screen.getByLabelText('Bring them to'), 'PACK-2');
    await user.click(await button('Done'));
    await shelf('A-03');
    expect(screen.getByLabelText('Bring them to')).toHaveValue('bin-PACK-2');
  });

  it('leads on when the task belongs to somebody else by now', async () => {
    const { state } = fakeRound();
    const { user } = await start();
    await user.click(await button('Leave it to somebody else'));
    expect(await screen.findByText(/^You do not have this task/)).toBeInTheDocument();
    state.done = 1;
    await user.click(await button('Get the next task'));
    expect(await shelf('A-03')).toBeInTheDocument();
  });
});
