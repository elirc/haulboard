import type { Section } from '../../app/section';

export const driverSections: Section[] = [
  {
    path: 'route',
    label: 'Today',
    group: 'Fleet',
    roles: ['driver'],
    personal: true,
    routes: [
      {
        index: true,
        lazy: async () => ({ Component: (await import('./TodayPage')).TodayPage }),
      },
      {
        path: 'stops/:id',
        lazy: async () => ({ Component: (await import('./StopPage')).StopPage }),
      },
    ],
  },
];
