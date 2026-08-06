import type { ShipmentDetail, ShipmentLegView } from '@haulboard/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import { failure, fakeApi, fakeAuth, person } from '../../../test/fake-api';
import { renderApp } from '../../../test/render-app';
import { formatDate } from '../../format';
import { shipmentSections as sections } from './sections';

const place = (name: string, city: string) => ({
  name,
  line1: '1 Test Street',
  city,
  region: 'OR',
  postalCode: '97201',
  country: 'US',
});

const shipment = (changes: Partial<ShipmentDetail> = {}): ShipmentDetail => ({
  id: 'shipment-1',
  reference: 'HB-2026-000001',
  customer: { id: 'customer-1', code: 'TEST', name: 'Test Kitchenware' },
  customerRef: 'PO-77',
  status: 'booked',
  statusOccurredAt: '2026-07-02T10:00:00.000Z',
  serviceLevel: 'express',
  origin: place('Test Warehouse', 'Portland'),
  destination: place('Test Shop', 'Salem'),
  promisedAt: null,
  estimatedAt: null,
  deliveredAt: null,
  createdAt: '2026-07-02T09:00:00.000Z',
  bookedAt: '2026-07-02T10:00:00.000Z',
  priceCents: 4_250,
  fuelCents: 250,
  currency: 'USD',
  legs: [],
  parcels: [
    {
      id: 'parcel-1',
      weightGrams: 12_400,
      lengthMm: 600,
      widthMm: 400,
      heightMm: 300,
      description: 'Pans',
    },
  ],
  history: [
    {
      id: '1',
      from: null,
      to: 'created',
      source: 'user',
      reason: null,
      occurredAt: '2026-07-02T09:00:00.000Z',
      recordedAt: '2026-07-02T09:00:00.000Z',
    },
    {
      id: '2',
      from: 'created',
      to: 'booked',
      source: 'user',
      reason: null,
      occurredAt: '2026-07-02T10:00:00.000Z',
      recordedAt: '2026-07-02T10:00:00.000Z',
    },
  ],
  ...changes,
});

const leg = (trackingNumber: string | null): ShipmentLegView => ({
  id: 'leg-1',
  sequence: 1,
  carrier: { id: 'test', name: 'Test Carrier' },
  carrierService: null,
  trackingNumber,
  status: 'booked',
  statusOccurredAt: '2026-07-02T10:00:00.000Z',
  origin: place('Test Warehouse', 'Portland'),
  destination: place('Test Shop', 'Salem'),
});

const page = (items: unknown[]) => ({ body: { items, nextCursor: null } });

describe('the list of shipments', () => {
  it('reads the filters from the address and sends whole days', async () => {
    const queries: string[] = [];
    fakeApi({
      ...fakeAuth(person('customer')).routes,
      'GET /api/shipments': ({ query }) => {
        queries.push(query.toString());
        return page([shipment()]);
      },
    });
    renderApp({
      path: '/shipments?q=HB-2026&status=booked&from=2026-07-01&to=2026-07-02',
      sections,
    });

    expect(await screen.findByRole('link', { name: 'HB-2026-000001' })).toBeInTheDocument();
    expect(Object.fromEntries(new URLSearchParams(queries[0]))).toEqual({
      q: 'HB-2026',
      status: 'booked',
      createdFrom: new Date(2026, 6, 1).toISOString(),
      createdTo: new Date(2026, 6, 3).toISOString(),
    });
    expect(screen.getByLabelText('Reference')).toHaveValue('HB-2026');
    expect(screen.getByLabelText('Status')).toHaveValue('booked');
  });

  it('applies a status at once, a text with Enter, and clears both', async () => {
    fakeApi({
      ...fakeAuth(person('dispatcher')).routes,
      'GET /api/shipments': ({ query }) =>
        page(query.get('q') === 'PO-77' && query.get('status') === 'booked' ? [] : [shipment()]),
    });
    const { user } = renderApp({ path: '/shipments', sections });
    await screen.findByRole('link', { name: 'HB-2026-000001' });

    await user.selectOptions(screen.getByLabelText('Status'), 'Booked');
    await user.type(screen.getByLabelText('Reference'), 'PO-77{Enter}');
    expect(await screen.findByText('No shipments match these filters')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByRole('link', { name: 'HB-2026-000001' })).toBeInTheDocument();
    expect(screen.getByLabelText('Reference')).toHaveValue('');
    expect(screen.getByLabelText('Status')).toHaveValue('');
  });

  it('names the date that makes no sense, and does not offer to try again', async () => {
    fakeApi({
      ...fakeAuth(person('dispatcher')).routes,
      'GET /api/shipments': () =>
        failure(422, 'invalid_input', 'Some fields are not valid', [
          { path: 'createdTo', message: 'Must be later than createdFrom' },
        ]),
    });
    renderApp({ path: '/shipments?from=2026-07-10&to=2026-07-01', sections });
    expect(await screen.findByRole('alert')).toHaveTextContent('Some fields are not valid');
    expect(screen.getByLabelText('Created until')).toHaveAccessibleDescription(
      'Choose the same day or a later one',
    );
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('names the customer for staff only', async () => {
    fakeApi({
      ...fakeAuth(person('customer')).routes,
      'GET /api/shipments': () => page([shipment()]),
    });
    renderApp({ path: '/shipments', sections });
    await screen.findByRole('link', { name: 'HB-2026-000001' });
    expect(screen.queryByText('Test Kitchenware')).not.toBeInTheDocument();
  });

  it('shows when it arrived or is expected, and nothing for a cancelled one', async () => {
    const inDays = (days: number) => new Date(Date.now() + days * 24 * 60 * 60_000).toISOString();
    const dates = { promisedAt: inDays(1), estimatedAt: inDays(2) };
    const passed = { promisedAt: inDays(-2), estimatedAt: inDays(-4) };
    fakeApi({
      ...fakeAuth(person('customer')).routes,
      'GET /api/shipments': () =>
        page([
          shipment({ ...dates, id: '1', reference: 'on its way' }),
          shipment({
            ...dates,
            id: '2',
            reference: 'arrived',
            status: 'delivered',
            deliveredAt: '2026-07-08T12:00:00.000Z',
          }),
          shipment({ ...dates, id: '3', reference: 'stopped', status: 'cancelled' }),
          shipment({ ...passed, id: '4', reference: 'late' }),
        ]),
    });
    renderApp({ path: '/shipments', sections });
    await screen.findByRole('link', { name: 'on its way' });

    const column = screen
      .getAllByRole('columnheader')
      .findIndex((header) => header.textContent === 'Delivery');
    const delivery = (reference: string) => {
      const row = screen.getByRole('link', { name: reference }).closest('tr')!;
      return row.cells[column]!;
    };
    expect(delivery('on its way')).toHaveTextContent(formatDate(dates.estimatedAt));
    expect(delivery('arrived')).toHaveTextContent(formatDate('2026-07-08T12:00:00.000Z'));
    expect(delivery('stopped')).toHaveTextContent('–');
    expect(delivery('late')).toHaveTextContent(formatDate(passed.promisedAt));
  });

  it('comes back from a shipment with the same filters', async () => {
    fakeApi({
      ...fakeAuth(person('dispatcher')).routes,
      'GET /api/shipments': () => page([shipment()]),
      'GET /api/shipments/shipment-1': () => ({ body: shipment() }),
    });
    const { user } = renderApp({ path: '/shipments?status=booked', sections });
    await user.click(await screen.findByRole('link', { name: 'HB-2026-000001' }));
    await screen.findByRole('heading', { name: 'HB-2026-000001', level: 1 });

    await user.click(within(screen.getByRole('main')).getByRole('link', { name: 'Shipments' }));
    expect(await screen.findByLabelText('Status')).toHaveValue('booked');
  });
});

describe('one shipment', () => {
  const open = (role: Parameters<typeof person>[0], value: ShipmentDetail) => {
    fakeApi({
      ...fakeAuth(person(role)).routes,
      'GET /api/shipments/shipment-1': () => ({ body: value }),
    });
    return renderApp({ path: '/shipments/shipment-1', sections });
  };

  it('shows the route, the parcels and the history, newest first', async () => {
    open('billing', shipment());
    expect(await screen.findByText('Test Warehouse')).toBeInTheDocument();
    expect(screen.getByText('Test Shop')).toBeInTheDocument();
    expect(screen.getByText('$42.50')).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /Pans 12.4 kg 60 × 40 × 30 cm/ })).toBeInTheDocument();

    const history = screen.getByRole('region', { name: 'History' });
    const entries = within(history).getAllByRole('listitem');
    expect(entries.map((entry) => entry.textContent)).toEqual([
      expect.stringMatching(/^Booked/),
      expect.stringMatching(/^Created/),
    ]);
  });

  it('says when a report came in late', async () => {
    const [created] = shipment().history;
    const late = {
      ...created!,
      source: 'carrier:test' as const,
      recordedAt: '2026-07-02T15:00:00Z',
    };
    open('dispatcher', shipment({ history: [late] }));
    expect(await screen.findByText(/^By the carrier, reported/)).toBeInTheDocument();
  });

  it.each([
    ['customer', 'booked', true],
    ['customer', 'exception', false],
    ['dispatcher', 'exception', true],
    ['dispatcher', 'delivered', false],
    ['billing', 'booked', false],
  ] as const)('offers a %s to cancel a shipment that is %s: %s', async (role, status, offered) => {
    open(role, shipment({ status }));
    await screen.findByRole('heading', { name: 'HB-2026-000001', level: 1 });
    expect(screen.queryAllByRole('button', { name: 'Cancel shipment' })).toHaveLength(
      offered ? 1 : 0,
    );
  });

  it('tells a customer to contact us when there is a problem', async () => {
    open('customer', shipment({ status: 'exception' }));
    expect(await screen.findByText(/Contact us if you want to cancel it/)).toBeInTheDocument();
  });

  it('shows who took the goods from our own driver', async () => {
    const ours = { ...leg(null), carrier: { id: 'own_fleet', name: 'Our fleet' } };
    const proof = {
      id: 'proof-1',
      recipientName: 'Jo Doe',
      deliveredAt: '2026-07-03T10:00:00.000Z',
      photoUrl: '/api/shipments/shipment-1/proofs/proof-1/photo',
      signatureUrl: null,
    };
    fakeApi({
      ...fakeAuth(person('customer')).routes,
      'GET /api/shipments/shipment-1': () => ({ body: shipment({ legs: [ours] }) }),
      'GET /api/shipments/shipment-1/proofs': () => ({ body: [proof] }),
    });
    renderApp({ path: '/shipments/shipment-1', sections });
    expect(await screen.findByText(/^Taken by Jo Doe/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'The delivered goods' })).toHaveAttribute(
      'src',
      proof.photoUrl,
    );
    expect(screen.queryByRole('img', { name: /Signature/ })).not.toBeInTheDocument();
  });

  it('explains an unknown shipment', async () => {
    fakeApi({
      ...fakeAuth(person('customer')).routes,
      'GET /api/shipments/shipment-1': () => failure(404, 'not_found', 'Shipment not found'),
    });
    renderApp({ path: '/shipments/shipment-1', sections });
    expect(await screen.findByRole('alert')).toHaveTextContent('Shipment not found');
  });
});

describe('cancelling', () => {
  const confirm = async (user: ReturnType<typeof renderApp>['user'], reason: string) => {
    await user.click(await screen.findByRole('button', { name: 'Cancel shipment' }));
    const dialog = screen.getByRole('dialog', { name: 'Cancel HB-2026-000001?' });
    if (reason) await user.type(within(dialog).getByLabelText('Reason (optional)'), reason);
    await user.click(within(dialog).getByRole('button', { name: 'Cancel shipment' }));
  };

  it('sends the reason and shows the new status', async () => {
    let current = shipment();
    let sent: unknown;
    fakeApi({
      ...fakeAuth(person('customer')).routes,
      'GET /api/shipments/shipment-1': () => ({ body: current }),
      'POST /api/shipments/shipment-1/cancel': ({ body }) => {
        sent = body;
        current = shipment({ status: 'cancelled' });
        return { body: current };
      },
    });
    const { user } = renderApp({ path: '/shipments/shipment-1', sections });
    await confirm(user, 'Ordered twice');

    expect(await screen.findByText('HB-2026-000001 is cancelled')).toBeInTheDocument();
    expect(sent).toEqual({ reason: 'Ordered twice' });
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Cancel shipment' })).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it.each([
    ['customer', 'has a label', leg('TRACK-1'), /is already bought, so cancelling costs \$15\.00/],
    ['customer', 'has none yet', leg(null), /free until the label is bought.* costs \$15\.00/],
    ['dispatcher', 'has a label', leg('TRACK-1'), null],
  ] as const)('tells a %s about the fee when a shipment %s', async (role, _, one, text) => {
    fakeApi({
      ...fakeAuth(person(role)).routes,
      'GET /api/shipments/shipment-1': () => ({ body: shipment({ legs: [one] }) }),
    });
    const { user } = renderApp({ path: '/shipments/shipment-1', sections });
    await user.click(await screen.findByRole('button', { name: 'Cancel shipment' }));
    const dialog = screen.getByRole('dialog');
    if (text) expect(dialog).toHaveAccessibleDescription(text);
    else expect(within(dialog).queryByText(/costs/)).not.toBeInTheDocument();
  });

  it('knows about a label that was bought after the page was loaded', async () => {
    let current = shipment({ legs: [leg(null)] });
    fakeApi({
      ...fakeAuth(person('customer')).routes,
      'GET /api/shipments/shipment-1': () => ({ body: current }),
    });
    const { user } = renderApp({ path: '/shipments/shipment-1', sections });
    const button = await screen.findByRole('button', { name: 'Cancel shipment' });
    current = shipment({ legs: [leg('TRACK-1')] });
    await user.click(button);
    expect(await screen.findByText(/already bought/)).toBeInTheDocument();
  });

  it('explains when the shipment was picked up in the meantime', async () => {
    let current = shipment();
    fakeApi({
      ...fakeAuth(person('customer')).routes,
      'GET /api/shipments/shipment-1': () => ({ body: current }),
      'POST /api/shipments/shipment-1/cancel': () => {
        current = shipment({ status: 'picked_up' });
        return failure(
          409,
          'invalid_transition',
          'A shipment that is picked up cannot be cancelled',
        );
      },
    });
    const { user } = renderApp({ path: '/shipments/shipment-1', sections });
    await confirm(user, '');

    expect(await screen.findByText(/^Too late/)).toHaveTextContent('"Picked up" by now');
    // Asking again could only fail again, so there is no button for it any more.
    expect(screen.queryByRole('button', { name: 'Cancel shipment' })).not.toBeInTheDocument();
    // The page behind the question is up to date as well.
    expect(screen.getByText('Picked up')).toBeInTheDocument();
  });
});

describe('the tracking link', () => {
  const URL = 'http://localhost:5400/track/some-token';
  const PATH = '/api/shipments/shipment-1/tracking-link';

  it('is made, copied and turned off', async () => {
    const calls = fakeApi({
      ...fakeAuth(person('customer')).routes,
      'GET /api/shipments/shipment-1': () => ({ body: shipment() }),
      [`GET ${PATH}`]: () => ({ body: { link: null } }),
      [`POST ${PATH}`]: () => ({ body: { url: URL, createdAt: '2026-08-11T10:00:00.000Z' } }),
      [`DELETE ${PATH}`]: () => ({ status: 204 }),
    });
    const { user } = renderApp({ path: '/shipments/shipment-1', sections });
    await user.click(await screen.findByRole('button', { name: 'Tracking link' }));
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription(/no names and no addresses/);

    await user.click(await screen.findByRole('button', { name: 'Create link' }));
    expect(await screen.findByLabelText('Link')).toHaveValue(URL);
    await user.click(screen.getByRole('button', { name: 'Copy link' }));
    expect(await screen.findByText('Link copied')).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toBe(URL);

    await user.click(screen.getByRole('button', { name: 'Turn off' }));
    expect(screen.getByRole('dialog', { name: 'Turn off this link?' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy link' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(screen.getByLabelText('Link')).toHaveValue(URL);

    await user.click(screen.getByRole('button', { name: 'Turn off' }));
    await user.click(screen.getByRole('button', { name: 'Turn off' }));
    expect(await screen.findByRole('button', { name: 'Create link' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Link')).not.toBeInTheDocument();
    expect(calls.filter((call) => call.endsWith('tracking-link'))).toEqual([
      `GET ${PATH}`,
      `POST ${PATH}`,
      `DELETE ${PATH}`,
    ]);
  });

  it('is not offered to roles that cannot make one', async () => {
    fakeApi({
      ...fakeAuth(person('billing')).routes,
      'GET /api/shipments/shipment-1': () => ({ body: shipment() }),
    });
    renderApp({ path: '/shipments/shipment-1', sections });
    await screen.findByRole('heading', { name: 'HB-2026-000001', level: 1 });
    expect(screen.queryByRole('button', { name: 'Tracking link' })).not.toBeInTheDocument();
  });
});
