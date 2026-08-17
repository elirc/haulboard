import type { CustomerView, SavedAddress } from '@haulboard/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import { failure, fakeApi, fakeAuth, person } from '../../../test/fake-api';
import { renderApp } from '../../../test/render-app';
import { customerSections as sections } from './sections';

const customer: CustomerView = {
  id: 'customer-1',
  code: 'TEST',
  name: 'Test Kitchenware',
  status: 'suspended',
  currency: 'USD',
  billingEmail: 'billing@test.example',
  paymentTermsDays: 30,
  billingCycle: 'monthly',
  createdAt: '2026-06-24T09:00:00.000Z',
};
const warehouse: SavedAddress = {
  id: 'address-1',
  label: 'Main warehouse',
  name: 'Test Kitchenware',
  line1: '1 Test Street',
  line2: 'Dock 4',
  city: 'Portland',
  region: 'OR',
  postalCode: '97201',
  country: 'US',
  phone: '503-555-0101',
  createdAt: '2026-06-24T09:00:00.000Z',
};

/** The API for one customer. It keeps what the screens save. */
function fakeCustomer(role: Parameters<typeof person>[0], addresses: SavedAddress[] = [warehouse]) {
  const state = { addresses, sent: undefined as unknown };
  const path = '/api/customers/customer-1';
  const calls = fakeApi({
    ...fakeAuth(person(role)).routes,
    'GET /api/customers': () => ({ body: { items: [customer], nextCursor: null } }),
    [`GET ${path}`]: () => ({ body: customer }),
    [`GET ${path}/addresses`]: () => ({ body: { items: state.addresses, nextCursor: null } }),
    [`POST ${path}/addresses`]: ({ body }) => {
      state.sent = body;
      const saved = { ...(body as SavedAddress), id: 'address-2' };
      state.addresses = [saved, ...state.addresses];
      return { body: saved };
    },
    [`PUT ${path}/addresses/address-1`]: ({ body }) => {
      state.sent = body;
      const saved = { ...(body as SavedAddress), id: 'address-1' };
      state.addresses = [saved];
      return { body: saved };
    },
    [`POST ${path}/addresses/address-1/archive`]: () => {
      state.addresses = [];
      return { status: 204 };
    },
  });
  return Object.assign(state, { calls });
}

describe('customers, for staff', () => {
  it('leads from the list to an account and on to its shipments', async () => {
    fakeCustomer('dispatcher');
    const { user } = renderApp({ path: '/customers', sections });
    await user.click(await screen.findByRole('link', { name: 'Test Kitchenware' }));

    expect(
      await screen.findByRole('heading', { name: 'Test Kitchenware', level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByText('Suspended')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Show shipments' })).toHaveAttribute(
      'href',
      '/shipments?customer=customer-1',
    );
  });

  it.each([
    ['dispatcher', 'sees', false],
    ['admin', 'changes', true],
  ] as const)('a %s %s the saved addresses', async (role, _, canEdit) => {
    fakeCustomer(role);
    renderApp({ path: '/customers/customer-1', sections });
    expect(await screen.findByText('Main warehouse')).toBeInTheDocument();
    expect(screen.queryAllByRole('button', { name: 'Add address' })).toHaveLength(canEdit ? 1 : 0);
  });

  it('does not ask for addresses that billing may not see', async () => {
    const { calls } = fakeCustomer('billing');
    renderApp({ path: '/customers/customer-1', sections });
    await screen.findByText('billing@test.example');
    expect(calls).not.toContain('GET /api/customers/customer-1/addresses');
  });
});

describe('the account, for the customer', () => {
  it('says what a suspension means', async () => {
    fakeCustomer('customer');
    renderApp({ path: '/account', sections });
    expect(await screen.findByText('Suspended')).toBeInTheDocument();
    expect(screen.getByText(/^You cannot book new shipments/)).toBeInTheDocument();
  });
});

describe('saved addresses, for the customer', () => {
  it('adds one', async () => {
    const state = fakeCustomer('customer', []);
    const { user } = renderApp({ path: '/account', sections });
    await screen.findByText(/^No saved addresses/);
    await user.click(screen.getByRole('button', { name: 'Add address' }));

    const dialog = screen.getByRole('dialog', { name: 'Add an address' });
    const fill = (label: string, text: string) =>
      user.type(within(dialog).getByLabelText(label), text);
    await fill('Label', 'Shop');
    await fill('Person or company', 'Test Shop');
    await fill('Street and number', '2 Test Street');
    await fill('City', 'Salem');
    await fill('State or region', 'OR');
    await fill('Postal code', '97301');
    await user.click(within(dialog).getByRole('button', { name: 'Save address' }));

    expect(await screen.findByRole('heading', { name: 'Shop' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // Empty optional lines are left out, or the API would keep an empty line.
    expect(state.sent).toEqual({
      label: 'Shop',
      name: 'Test Shop',
      line1: '2 Test Street',
      city: 'Salem',
      region: 'OR',
      postalCode: '97301',
      country: 'US',
    });
  });

  it('shows whether an address was saved when the answer got lost', async () => {
    const auth = fakeAuth(person('customer'));
    const path = '/api/customers/customer-1';
    let addresses: SavedAddress[] = [warehouse];
    fakeApi({
      ...auth.routes,
      [`GET ${path}`]: () => ({ body: customer }),
      [`GET ${path}/addresses`]: () => ({ body: { items: addresses, nextCursor: null } }),
      [`PUT ${path}/addresses/address-1`]: () => {
        addresses = [{ ...warehouse, line1: '9 New Street' }];
        throw new TypeError('Failed to fetch');
      },
    });
    const { user } = renderApp({ path: '/account', sections });
    await user.click(await screen.findByRole('button', { name: 'Edit Main warehouse' }));
    await user.click(screen.getByRole('button', { name: 'Save address' }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(await screen.findByText('9 New Street')).toBeInTheDocument();
  });

  it('removes a line when it is cleared while editing', async () => {
    const state = fakeCustomer('customer');
    const { user } = renderApp({ path: '/account', sections });
    await user.click(await screen.findByRole('button', { name: 'Edit Main warehouse' }));
    await user.clear(screen.getByLabelText('Suite, floor or dock (optional)'));
    await user.click(screen.getByRole('button', { name: 'Save address' }));

    await waitFor(() => expect(screen.queryByText('Dock 4')).not.toBeInTheDocument());
    expect(state.sent).not.toHaveProperty('line2');
    expect(state.sent).toMatchObject({ label: 'Main warehouse', phone: '503-555-0101' });
  });

  it('keeps the form and names the field when the API refuses it', async () => {
    const auth = fakeAuth(person('customer'));
    const path = '/api/customers/customer-1';
    fakeApi({
      ...auth.routes,
      [`GET ${path}`]: () => ({ body: customer }),
      [`GET ${path}/addresses`]: () => ({ body: { items: [warehouse], nextCursor: null } }),
      [`PUT ${path}/addresses/address-1`]: () =>
        failure(422, 'invalid_input', 'Some fields are not valid', [
          { path: 'postalCode', message: 'Unknown postal code' },
        ]),
    });
    const { user } = renderApp({ path: '/account', sections });
    await user.click(await screen.findByRole('button', { name: 'Edit Main warehouse' }));
    await user.click(screen.getByRole('button', { name: 'Save address' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Some fields are not valid');
    expect(screen.getByLabelText('Postal code')).toHaveAccessibleDescription('Unknown postal code');
    expect(screen.getByLabelText('Postal code')).toHaveValue('97201');
  });

  it('archives one after a question', async () => {
    fakeCustomer('customer');
    const { user } = renderApp({ path: '/account', sections });
    await user.click(await screen.findByRole('button', { name: 'Archive Main warehouse' }));
    await user.click(screen.getByRole('button', { name: 'Archive address' }));
    expect(await screen.findByText(/^No saved addresses/)).toBeInTheDocument();
  });
});
