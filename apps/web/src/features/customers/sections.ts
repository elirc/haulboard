import type { Section } from '../../app/section';

export const customerSections: Section[] = [
  {
    path: 'customers',
    label: 'Customers',
    group: 'Shipping',
    roles: ['dispatcher', 'warehouse', 'billing'],
    routes: [
      {
        index: true,
        lazy: async () => ({ Component: (await import('./CustomersPage')).CustomersPage }),
      },
      {
        path: ':id',
        lazy: async () => ({ Component: (await import('./CustomerPage')).CustomerPage }),
      },
    ],
  },
  {
    path: 'account',
    label: 'Account',
    group: 'Settings',
    roles: ['customer'],
    personal: true,
    routes: [
      {
        index: true,
        lazy: async () => ({ Component: (await import('./AccountPage')).AccountPage }),
      },
    ],
  },
];
