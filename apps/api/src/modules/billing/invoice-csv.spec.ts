import { linesToCsv } from './invoice-csv';
import type { InvoiceLine } from './invoices.repository';

const line = (overrides: Partial<InvoiceLine>): InvoiceLine => ({
  id: '4f0f7c1e-0000-4000-8000-000000000001',
  type: 'base',
  description: 'Transport, standard',
  amountCents: 1000,
  incurredAt: new Date('2026-06-30T23:59:30Z'),
  shipment: { id: '4f0f7c1e-0000-4000-8000-000000000002', reference: 'SHP-1', customerRef: null },
  ...overrides,
});

const rowsOf = (lines: InvoiceLine[]) => linesToCsv(lines, 'USD').split('\r\n').slice(1, -1);

describe('linesToCsv', () => {
  it('writes amounts as decimals, and quotes what has a comma or a quote', () => {
    const credit = line({
      type: 'adjustment',
      description: 'Box marked "fragile"',
      amountCents: -5,
      shipment: null,
    });
    expect(rowsOf([line({}), credit])).toEqual([
      'SHP-1,,2026-06-30,base,"Transport, standard",10.00,USD',
      ',,2026-06-30,adjustment,"Box marked ""fragile""",-0.05,USD',
    ]);
  });

  it('keeps a spreadsheet from running a text that somebody typed', () => {
    const shipment = { id: '', reference: 'SHP-1', customerRef: '=HYPERLINK("https://x.example")' };
    expect(rowsOf([line({ shipment, description: '+1 parcel' })])).toEqual([
      `SHP-1,"'=HYPERLINK(""https://x.example"")",2026-06-30,base,'+1 parcel,10.00,USD`,
    ]);
  });
});
