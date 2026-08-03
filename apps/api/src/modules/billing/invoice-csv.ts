import { formatDay } from './days';
import type { InvoiceLine } from './invoices.repository';

const HEADER = [
  'Shipment',
  'Customer reference',
  'Date',
  'Type',
  'Description',
  'Amount',
  'Currency',
];

export function linesToCsv(lines: readonly InvoiceLine[], currency: string): string {
  const rows = lines.map(({ shipment, incurredAt, type, description, amountCents }) => [
    shipment?.reference ?? '',
    asText(shipment?.customerRef ?? ''),
    formatDay(incurredAt),
    type,
    asText(description),
    (amountCents / 100).toFixed(2),
    currency,
  ]);
  return [HEADER, ...rows].map((row) => `${row.map(quote).join(',')}\r\n`).join('');
}

/**
 * People type these texts, and others open the file. A spreadsheet would run a text that
 * starts like a formula, and the apostrophe stops that.
 */
function asText(text: string): string {
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

function quote(cell: string): string {
  return /[",\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;
}
