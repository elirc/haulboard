import type { Section } from '../../app/section';

export const invoiceSections: Section[] = [
  {
    path: 'invoices',
    label: 'Invoices',
    group: 'Billing',
    roles: ['customer', 'billing'],
    routes: [
      {
        index: true,
        lazy: async () => ({ Component: (await import('./InvoicesPage')).InvoicesPage }),
      },
      {
        path: ':id',
        lazy: async () => ({ Component: (await import('./InvoicePage')).InvoicePage }),
      },
    ],
  },
];
