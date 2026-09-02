import type { Section } from '../../app/section';
import { MOVEMENT_ROLES } from './movements';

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
  {
    path: 'picking',
    label: 'Picking',
    group: 'Warehouse',
    roles: ['warehouse'],
    routes: [
      {
        index: true,
        lazy: async () => ({ Component: (await import('./PickingPage')).PickingPage }),
      },
    ],
  },
  {
    path: 'packing',
    label: 'Packing',
    group: 'Warehouse',
    roles: ['warehouse'],
    routes: [
      {
        index: true,
        lazy: async () => ({ Component: (await import('./PackingPage')).PackingPage }),
      },
      {
        path: ':id',
        lazy: async () => ({ Component: (await import('./PackOrderPage')).PackOrderPage }),
      },
    ],
  },
  {
    path: 'stock',
    label: 'Stock',
    group: 'Warehouse',
    roles: ['customer', 'dispatcher', 'warehouse', 'billing'],
    routes: [
      {
        index: true,
        lazy: async () => ({ Component: (await import('./StockPage')).StockPage }),
      },
      {
        path: ':id',
        lazy: async () => ({ Component: (await import('./ItemPage')).ItemPage }),
      },
    ],
  },
  {
    path: 'movements',
    label: 'Stock movements',
    group: 'Warehouse',
    roles: MOVEMENT_ROLES,
    routes: [
      {
        index: true,
        lazy: async () => ({ Component: (await import('./MovementsPage')).MovementsPage }),
      },
    ],
  },
];
