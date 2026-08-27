import type { Section } from '../../app/section';

export const warehouseSections: Section[] = [
  {
    path: 'receiving',
    label: 'Receiving',
    group: 'Warehouse',
    roles: ['dispatcher', 'warehouse'],
    routes: [
      {
        index: true,
        lazy: async () => ({ Component: (await import('./ReceiptsPage')).ReceiptsPage }),
      },
      {
        path: ':id',
        lazy: async () => ({ Component: (await import('./ReceiptPage')).ReceiptPage }),
      },
    ],
  },
  {
    path: 'putaway',
    label: 'Putaway',
    group: 'Warehouse',
    roles: ['warehouse'],
    routes: [
      {
        index: true,
        lazy: async () => ({ Component: (await import('./PutawayPage')).PutawayPage }),
      },
    ],
  },
];
