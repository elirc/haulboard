import type { Section } from '../../app/section';

export const shipmentSections: Section[] = [
  {
    path: 'shipments',
    label: 'Shipments',
    group: 'Shipping',
    roles: ['customer', 'dispatcher', 'warehouse', 'billing'],
    routes: [
      {
        index: true,
        lazy: async () => ({ Component: (await import('./ShipmentsPage')).ShipmentsPage }),
      },
      {
        path: ':id',
        lazy: async () => ({ Component: (await import('./ShipmentPage')).ShipmentPage }),
      },
    ],
  },
  {
    path: 'exceptions',
    label: 'Exceptions',
    group: 'Shipping',
    roles: ['dispatcher'],
    routes: [
      {
        index: true,
        lazy: async () => ({
          Component: (await import('./exceptions/ExceptionsPage')).ExceptionsPage,
        }),
      },
      {
        path: ':id',
        lazy: async () => ({
          Component: (await import('./exceptions/ExceptionPage')).ExceptionPage,
        }),
      },
    ],
  },
];
