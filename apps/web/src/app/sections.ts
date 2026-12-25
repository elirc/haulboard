import { customerSections } from '../features/customers/sections';
import { driverSections } from '../features/driver/sections';
import { invoiceSections } from '../features/invoices/sections';
import { shipmentSections } from '../features/shipments/sections';
import { warehouseSections } from '../features/warehouse/sections';
import type { Section } from './section';

/**
 * Every section of the app. A feature exports its sections from
 * `src/features/<domain>/sections.ts` and adds one line here. Within a group,
 * the navigation follows this order.
 */
export const sections: Section[] = [
  ...shipmentSections,
  ...customerSections,
  ...warehouseSections,
  ...invoiceSections,
  ...driverSections,
];
