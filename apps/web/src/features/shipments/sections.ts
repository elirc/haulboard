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
];
