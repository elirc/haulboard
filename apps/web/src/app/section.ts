import type { Role } from '@haulboard/contracts';
import type { RouteObject } from 'react-router';

/** Headings in the navigation, in the order people see them. */
export const NAV_GROUPS = [
  'Shipping',
  'Warehouse',
  'Fleet',
  'Billing',
  'Reports',
  'Settings',
] as const;

/** One link in the navigation and the pages behind it. */
export interface Section {
  /** Without a slash at the start: `shipments` or `settings/webhooks`. */
  path: string;
  label: string;
  group: (typeof NAV_GROUPS)[number];
  /** Who sees the link and may open the pages. Admins always may. Match the API's `@Roles`. */
  roles: readonly Role[];
  /**
   * The pages are about the person's own account or route. Admins have neither, so this
   * takes the section away from them.
   */
  personal?: boolean;
  /** Pages, relative to `path`. The one with `index: true` opens from the navigation. */
  routes: RouteObject[];
}
