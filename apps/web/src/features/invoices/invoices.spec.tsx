import {
  IDEMPOTENCY_KEY_HEADER,
  type InvoiceLineView,
  type InvoiceView,
  type PayInvoiceInput,
  type PaymentView,
  type Role,
} from '@haulboard/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { fakeApi, fakeAuth, person } from '../../../test/fake-api';
import { renderApp } from '../../../test/render-app';
import { invoiceSections as sections } from './sections';

const invoice = (changes: Partial<InvoiceView> = {}): InvoiceView => ({
  id: 'invoice-1',
  number: 'INV-2026-000001',
  customerId: 'customer-1',
  billedTo: { name: 'Test Kitchenware', email: 'billing@test.example' },
  status: 'issued',
  currency: 'USD',
  totalCents: 100_000,
  paidCents: 0,
  pendingCents: 0,
  periodEnd: '2026-08-01T00:00:00.000Z',
  issuedAt: '2026-08-02T12:00:00.000Z',
  dueDate: '2026-09-01',
  paidAt: null,
  ...changes,
});
const payment = (changes: Partial<PaymentView> = {}): PaymentView => ({
  id: 'payment-1',
  invoiceId: 'invoice-1',
  status: 'pending',
  amountCents: 40_000,
  failureReason: null,
  createdAt: '2026-08-12T12:00:00.000Z',
  completedAt: null,
  ...changes,
});
const line: InvoiceLineView = {
  chargeId: 'charge-1',
  type: 'base',
  description: 'Transport, express',
  amountCents: 100_000,
  incurredAt: '2026-07-20T12:00:00.000Z',
  shipment: { id: 'shipment-1', reference: 'SHP-00000001', customerRef: 'PO-7' },
};

const page = (items: unknown[], total = items.length) => ({
  body: { items, page: 1, pageSize: 25, total },
});

/** The API for one invoice. It keeps the payment, and `lostAnswers` says how often it is silent. */
function fakeInvoice(
  role: Role,
  {
    payments = [] as PaymentView[],
    lostAnswers = 0,
    ...start
  }: Partial<InvoiceView> & {
    payments?: PaymentView[];
    lostAnswers?: number;
  } = {},
) {
  const state = {
    invoice: invoice(start),
    payments,
    sent: [] as { key: string | null; body: unknown }[],
  };
  const path = '/api/invoices/invoice-1';
  fakeApi({
    ...fakeAuth(person(role)).routes,
    [`GET ${path}`]: () => ({ body: state.invoice }),
    [`GET ${path}/lines`]: () => page([line]),
    [`GET ${path}/payments`]: () => page(state.payments),
    [`POST ${path}/payments`]: ({ body, headers }) => {
      state.sent.push({ key: headers.get(IDEMPOTENCY_KEY_HEADER), body });
      const { amountCents } = body as PayInvoiceInput;
      state.payments = [payment({ amountCents })];
      state.invoice = { ...state.invoice, pendingCents: amountCents };
      if (state.sent.length <= lostAnswers) throw new TypeError('Failed to fetch');
      return { status: 201, body: state.payments[0] };
    },
  });
  return state;
}

describe('the list of invoices', () => {
  function fakeList(role: Role, total = 1) {
    const queries: string[] = [];
    fakeApi({
      ...fakeAuth(person(role)).routes,
      'GET /api/invoices': ({ query }) => {
        queries.push(query.toString());
        return page([invoice({ paidCents: 25_000 })], total);
      },
    });
    return queries;
  }

  it('shows a customer what is still open, and until when', async () => {
    fakeList('customer');
    renderApp({ path: '/invoices', sections });
    const row = (await screen.findByRole('link', { name: 'INV-2026-000001' })).closest('tr')!;
    expect(row).toHaveTextContent('Sep 1, 2026');
    expect(row).toHaveTextContent('$1,000.00$750.00');
    expect(screen.queryByText('Test Kitchenware')).not.toBeInTheDocument();
  });

  it('has filters and pages, and shows staff the customer', async () => {
    const queries = fakeList('billing', 30);
    const { user } = renderApp({ path: '/invoices', sections });
    expect(await screen.findByText('Test Kitchenware')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 2, 30 in all')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(queries).toEqual(['', 'page=2']));

    // A filter starts again at the first page.
    await user.selectOptions(screen.getByLabelText('Status'), 'Overdue');
    await waitFor(() => expect(queries.at(-1)).toBe('status=overdue'));
  });
});

describe('one invoice', () => {
  const openDialog = async (user: UserEvent) => {
    await user.click(await screen.findByRole('button', { name: 'Pay' }));
    return within(screen.getByRole('dialog', { name: 'Pay INV-2026-000001' }));
  };

  it('is paid in part, and the page shows how that goes on', async () => {
    const state = fakeInvoice('customer');
    const { user } = renderApp({ path: '/invoices/invoice-1', sections });
    const dialog = await openDialog(user);
    const amount = dialog.getByLabelText('Amount in USD');
    expect(amount).toHaveValue(1000);
    await user.clear(amount);
    await user.type(amount, '19.99');
    await user.click(dialog.getByRole('button', { name: 'Pay' }));

    expect(await screen.findByText(/^The payment of \$19\.99 is being/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(state.sent).toEqual([
      {
        key: expect.stringMatching(/^[\w-]{36}$/),
        body: { amountCents: 1999, cardToken: 'tok_test_ok' },
      },
    ]);

    state.invoice = invoice({ paidCents: 1999 });
    state.payments = [payment({ amountCents: 1999, status: 'succeeded' })];
    expect(await screen.findByText('$980.01', {}, { timeout: 4000 })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(/being processed/i)).not.toBeInTheDocument(), {
      timeout: 4000,
    });
  }, 15_000);

  it('gets the same payment again when no answer came', async () => {
    const state = fakeInvoice('customer', { lostAnswers: 1 });
    const { user } = renderApp({ path: '/invoices/invoice-1', sections });
    const dialog = await openDialog(user);
    await user.click(dialog.getByRole('button', { name: 'Pay' }));

    expect(await dialog.findByRole('alert')).toHaveTextContent('We did not get an answer');
    expect(dialog.getByLabelText('Amount in USD')).toBeDisabled();
    await user.click(dialog.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(state.sent).toHaveLength(2);
    expect(state.sent[1]).toEqual(state.sent[0]);
  });

  it('says why a payment failed, and can still be paid', async () => {
    const failed = payment({ status: 'failed', failureReason: 'The bank refused the card' });
    fakeInvoice('customer', { payments: [failed] });
    renderApp({ path: '/invoices/invoice-1', sections });
    expect(
      await screen.findByText(/^The payment of \$400\.00 failed: The bank refused the card\./),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pay' })).toBeInTheDocument();
  });

  it.each([
    ['customer', 'that is paid', { status: 'paid', paidCents: 100_000 }],
    ['customer', 'with all of it under way', { pendingCents: 100_000 }],
    ['billing', 'that is open', {}],
  ] as const)('has no button to pay for %s when it is one %s', async (role, _, start) => {
    fakeInvoice(role, start);
    renderApp({ path: '/invoices/invoice-1', sections });
    expect(await screen.findByRole('link', { name: 'SHP-00000001' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download CSV' })).toHaveAttribute(
      'href',
      '/api/invoices/invoice-1/lines.csv',
    );
    expect(screen.queryByRole('button', { name: 'Pay' })).not.toBeInTheDocument();
  });
});
