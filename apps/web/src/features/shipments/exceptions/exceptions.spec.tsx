import type { ExceptionDetail, ShipmentStatus } from '@haulboard/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import { failure, fakeApi, fakeAuth, person } from '../../../../test/fake-api';
import { renderApp } from '../../../../test/render-app';
import { page, shipment, timelineRoute } from '../../../../test/shipments';
import { shipmentSections as sections } from '../sections';

const dana = person('dispatcher', 'Dana');
const omar = { id: 'user-Omar', name: 'Omar' };

const exception = (changes: Partial<ExceptionDetail> = {}): ExceptionDetail => ({
  id: 'exception-1',
  shipment: { id: 'shipment-1', reference: 'HB-2026-000001', status: 'exception' },
  customer: { id: 'customer-1', code: 'TEST', name: 'Test Kitchenware' },
  reason: 'Nobody was at home',
  source: 'carrier:test',
  carrier: { id: 'test', name: 'Test Carrier' },
  trackingNumber: 'TRACK-1',
  occurredAt: '2026-07-03T10:00:00.000Z',
  createdAt: '2026-07-03T10:01:00.000Z',
  assignee: null,
  resolvedAt: null,
  resolution: null,
  resolvedBy: null,
  resumesTo: 'in_transit',
  notes: [],
  ...changes,
});

const resolved = exception({
  shipment: { ...exception().shipment, status: 'in_transit' },
  resolvedAt: '2026-07-03T12:00:00.000Z',
  resolution: 'resumed',
  resolvedBy: { id: dana.id, name: dana.name },
  resumesTo: null,
});

describe('the queue', () => {
  it('shows what is open, and filters by who has it', async () => {
    const queries: string[] = [];
    fakeApi({
      ...fakeAuth(dana).routes,
      'GET /api/exceptions': ({ query }) => {
        queries.push(query.toString());
        return page(query.get('assignee') === 'me' ? [] : [exception({ assignee: omar })]);
      },
    });
    const { user } = renderApp({ path: '/exceptions', sections });
    const row = (await screen.findByRole('link', { name: 'HB-2026-000001' })).closest('tr')!;
    expect(row).toHaveTextContent('Nobody was at home');
    expect(within(row).getByText('Omar')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Taken by'), 'Me');
    expect(await screen.findByText('No exceptions match these filters')).toBeInTheDocument();
    expect(queries).toEqual(['state=open', 'state=open&assignee=me']);
  });

  it('shows how the others ended', async () => {
    fakeApi({ ...fakeAuth(dana).routes, 'GET /api/exceptions': () => page([resolved]) });
    renderApp({ path: '/exceptions?state=resolved', sections });
    expect(await screen.findByRole('cell', { name: 'Resumed' })).toBeInTheDocument();
    expect(screen.getByLabelText('Show')).toHaveValue('resolved');
  });
});

describe('one exception', () => {
  /** An API that remembers the last answer, like the real one. */
  const open = (start: ExceptionDetail, routes: Parameters<typeof fakeApi>[0] = {}) => {
    const server = { now: start, sent: undefined as unknown };
    const change = (method: string, next: ExceptionDetail) => ({
      [method]: ({ body }: { body: unknown }) => {
        server.sent = body;
        server.now = next;
        return { body: next };
      },
    });
    fakeApi({
      ...fakeAuth(dana).routes,
      'GET /api/exceptions/exception-1': () => ({ body: server.now }),
      'GET /api/exceptions/assignees': () => ({
        body: [{ id: dana.id, name: dana.name }, omar],
      }),
      'GET /api/shipments/shipment-1': () => ({
        body: shipment({ status: server.now.shipment.status }),
      }),
      ...change('PUT /api/exceptions/exception-1/assignee', { ...start, assignee: omar }),
      ...change('POST /api/exceptions/exception-1/resume', resolved),
      ...routes,
    });
    return { ...renderApp({ path: '/exceptions/exception-1', sections }), server };
  };
  const button = (name: string) => screen.findByRole('button', { name });

  it('shows what happened, whom to ask and where the goods go', async () => {
    open(exception());
    expect(await screen.findByText('Nobody was at home')).toBeInTheDocument();
    expect(screen.getByText('By the carrier')).toBeInTheDocument();
    expect(screen.getByText('TRACK-1')).toBeInTheDocument();
    expect(await screen.findByText('Test Shop')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'HB-2026-000001' })).toHaveAttribute(
      'href',
      '/shipments/shipment-1',
    );
  });

  it('can be taken with one click', async () => {
    const mine = exception({ assignee: { id: dana.id, name: dana.name } });
    const taken = { sent: undefined as unknown, now: exception() };
    const { user } = open(exception(), {
      'GET /api/exceptions/exception-1': () => ({ body: taken.now }),
      'PUT /api/exceptions/exception-1/assignee': ({ body }) => {
        taken.sent = body;
        taken.now = mine;
        return { body: mine };
      },
    });
    await user.click(await button('Take it'));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Take it' })).not.toBeInTheDocument(),
    );
    expect(taken.sent).toEqual({ assigneeId: dana.id, previousId: null });
  });

  it('says who was faster', async () => {
    let now = exception();
    const { user } = open(now, {
      'GET /api/exceptions/exception-1': () => ({ body: now }),
      'PUT /api/exceptions/exception-1/assignee': () => {
        now = exception({ assignee: omar });
        return failure(409, 'assignee_changed', 'Omar has it now');
      },
    });
    await user.click(await button('Take it'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Omar has it now');
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Take it' })).not.toBeInTheDocument(),
    );
  });

  it('can be handed over', async () => {
    const { user, server } = open(exception({ assignee: { id: dana.id, name: dana.name } }));
    await user.click(await button('Hand over'));
    const dialog = screen.getByRole('dialog', { name: 'Hand over' });
    expect(dialog).toHaveAccessibleDescription('Dana has it now.');
    const people = await within(dialog).findByLabelText('Who takes care of it');
    expect(people).toHaveValue(dana.id);
    await user.selectOptions(people, 'Omar');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Omar has it now')).toBeInTheDocument();
    expect(server.sent).toEqual({ assigneeId: omar.id, previousId: dana.id });
  });

  it('keeps notes, and empties the field after each', async () => {
    const note = {
      id: 'note-1',
      author: { id: dana.id, name: dana.name },
      text: 'Called the shop',
      createdAt: '2026-07-03T11:00:00.000Z',
    };
    let now = exception();
    const { user } = open(now, {
      'GET /api/exceptions/exception-1': () => ({ body: now }),
      'POST /api/exceptions/exception-1/notes': ({ body }) => {
        expect(body).toEqual({ text: 'Called the shop' });
        now = exception({ notes: [note] });
        return { status: 201, body: now };
      },
    });
    const field = await screen.findByLabelText('New note');
    await user.type(field, 'Called the shop{Enter}');
    const notes = screen.getByRole('region', { name: 'Notes' });
    expect(await within(notes).findByRole('listitem')).toHaveTextContent('Called the shopDana');
    expect(field).toHaveValue('');
  });

  it.each<[ShipmentStatus, RegExp]>([
    ['in_transit', /becomes "In transit" again/],
    ['booked', /waits for its pickup again/],
  ])('resumes to %s', async (resumesTo, text) => {
    const { user } = open(exception({ resumesTo }));
    await user.click(await button('Resume'));
    const dialog = screen.getByRole('dialog', { name: 'Is the problem solved?' });
    expect(dialog).toHaveAccessibleDescription(text);
    await user.click(within(dialog).getByRole('button', { name: 'Resume shipment' }));
    expect(await screen.findByText('HB-2026-000001 goes on')).toBeInTheDocument();
    expect(await screen.findByText(/by Dana,/)).toBeInTheDocument();
    for (const name of ['Resume', 'Hand over', 'Cancel shipment']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('cannot go on without a label', async () => {
    open(exception({ resumesTo: null }));
    expect(await screen.findByText(/gave us no label/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resume' })).not.toBeInTheDocument();
    expect(await button('Cancel shipment')).toBeInTheDocument();
  });
});

describe('a problem that nobody reported', () => {
  const open = (role: Parameters<typeof person>[0], status: ShipmentStatus) => {
    const server = { status, sent: undefined as unknown };
    fakeApi({
      ...fakeAuth(person(role)).routes,
      ...timelineRoute,
      'GET /api/shipments/shipment-1': () => ({ body: shipment({ status: server.status }) }),
      'POST /api/shipments/shipment-1/exceptions': ({ body }) => {
        server.sent = body;
        server.status = 'exception';
        return { status: 201, body: shipment({ status: 'exception' }) };
      },
      'GET /api/exceptions': ({ query }) => {
        expect(query.get('shipmentId')).toBe('shipment-1');
        return page([exception({ assignee: omar })]);
      },
    });
    return { ...renderApp({ path: '/shipments/shipment-1', sections }), server };
  };

  it.each([
    ['in_transit', 'Report a problem', 'Problem with HB-2026-000001', 'Report'],
    ['delivered', 'Reopen', 'Reopen HB-2026-000001?', 'Reopen'],
  ] as const)('goes to the exceptions from %s', async (status, opens, title, sends) => {
    const { user, server } = open('dispatcher', status);
    await user.click(await screen.findByRole('button', { name: opens }));
    const dialog = screen.getByRole('dialog', { name: title });
    await user.type(within(dialog).getByLabelText('What went wrong'), 'It went to number 18');
    await user.click(within(dialog).getByRole('button', { name: sends }));

    expect(await screen.findByRole('link', { name: 'Solve the problem' })).toHaveAttribute(
      'href',
      '/exceptions/exception-1',
    );
    expect(screen.getByText(/Omar has it/)).toBeInTheDocument();
    expect(server.sent).toEqual({ reason: 'It went to number 18' });
    expect(screen.queryByRole('button', { name: opens })).not.toBeInTheDocument();
  });

  it.each([
    ['customer', 'in_transit'],
    ['billing', 'delivered'],
    ['dispatcher', 'created'],
    ['dispatcher', 'cancelled'],
  ] as const)('is not for a %s when the shipment is %s', async (role, status) => {
    open(role, status);
    await screen.findByRole('heading', { name: 'HB-2026-000001', level: 1 });
    expect(
      screen.queryByRole('button', { name: /Report a problem|Reopen/ }),
    ).not.toBeInTheDocument();
  });
});
