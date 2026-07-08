import type { Role } from '@haulboard/contracts';
import { screen, within } from '@testing-library/react';
import { fakeApi, fakeAuth, person } from '../../test/fake-api';
import { renderApp } from '../../test/render-app';
import { PageHeader } from '../components';
import type { Section } from './section';

const section = (label: string, group: Section['group'], roles: Role[]): Section => ({
  path: label.toLowerCase(),
  label,
  group,
  roles,
  // Loaded on demand, as real sections are.
  routes: [{ index: true, lazy: async () => ({ element: <PageHeader title={label} /> }) }],
});

const sections = [
  section('Shipments', 'Shipping', ['customer', 'dispatcher']),
  section('Picking', 'Warehouse', ['warehouse']),
  section('Deliveries', 'Fleet', ['driver']),
  section('Invoices', 'Billing', ['customer', 'billing']),
  section('Users', 'Settings', []),
  { ...section('Account', 'Settings', ['customer']), personal: true },
];

function openAs(role: Role, path = '/') {
  fakeApi(fakeAuth(person(role)).routes);
  return renderApp({ path, sections });
}
const heading = (name: string) => screen.findByRole('heading', { name, level: 1 });

describe('navigation', () => {
  it.each<[Role, string[]]>([
    ['customer', ['Home', 'Shipments', 'Invoices', 'Account']],
    ['dispatcher', ['Home', 'Shipments']],
    ['warehouse', ['Home', 'Picking']],
    ['billing', ['Home', 'Invoices']],
    ['admin', ['Home', 'Shipments', 'Picking', 'Deliveries', 'Invoices', 'Users']],
  ])('shows a %s only their own sections', async (role, expected) => {
    openAs(role);
    const navigation = await screen.findByRole('navigation', { name: 'Main' });
    const links = within(navigation).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual(expected);
  });

  it('leaves out headings without sections', async () => {
    openAs('dispatcher');
    const navigation = await screen.findByRole('navigation', { name: 'Main' });
    const headings = within(navigation).getAllByRole('heading');
    expect(headings.map(({ textContent }) => textContent)).toEqual(['Shipping']);
  });

  it('opens a section, marks it and moves the focus to the page', async () => {
    const { user } = openAs('dispatcher');
    const navigation = await screen.findByRole('navigation', { name: 'Main' });
    await user.click(within(navigation).getByRole('link', { name: 'Shipments' }));

    expect(await heading('Shipments')).toBeInTheDocument();
    expect(within(navigation).getByRole('link', { current: 'page' })).toHaveTextContent(
      'Shipments',
    );
    expect(screen.getByRole('main')).toHaveFocus();
  });

  it('gives drivers no side navigation and lists their sections on Home', async () => {
    const { user } = openAs('driver');
    await user.click(await screen.findByRole('link', { name: 'Deliveries' }));

    expect(await heading('Deliveries')).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
  });

  it.each<[Role, string]>([
    ['customer', '/picking'],
    // Admins have no account of their own.
    ['admin', '/account'],
  ])('explains to a %s that %s is for another role', async (role, path) => {
    openAs(role, path);
    expect(await heading('Not available to you')).toBeInTheDocument();
  });

  it('has a page for unknown addresses', async () => {
    openAs('customer', '/nothing/here');
    expect(await heading('Page not found')).toBeInTheDocument();
  });

  it('opens and closes the menu of a narrow window', async () => {
    const { user } = openAs('dispatcher');
    const menu = await screen.findByRole('button', { name: 'Menu' });
    expect(menu).toHaveAttribute('aria-expanded', 'false');

    await user.click(menu);
    expect(menu).toHaveAttribute('aria-expanded', 'true');

    const navigation = screen.getByRole('navigation', { name: 'Main' });
    await user.click(within(navigation).getByRole('link', { name: 'Shipments' }));
    expect(menu).toHaveAttribute('aria-expanded', 'false');
  });
});
