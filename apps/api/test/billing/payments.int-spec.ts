import {
  TEST_CARDS,
  type InvoiceView,
  type OffsetPage,
  type PaymentView,
} from '@haulboard/contracts';
import { randomUUID } from 'node:crypto';
import { InvoicesService } from '../../src/modules/billing/invoices.service';
import { MockPaymentProvider } from '../../src/modules/billing/mock-payment-provider';
import { PaymentProvider } from '../../src/modules/billing/payment-provider';
import { PaymentRun, REPEAT_SAFE_MS } from '../../src/modules/billing/payment-run';
import { PaymentsService } from '../../src/modules/billing/payments.service';
import { createTestApp, type TestApp, type TestClient } from '../support/app';

const [GOOD_CARD, REFUSED_CARD] = TEST_CARDS;
const HOUR_MS = 60 * 60_000;

describe('payments', () => {
  let t: TestApp;
  let run: PaymentRun;
  let provider: MockPaymentProvider;
  let billing: TestClient;

  beforeAll(async () => {
    t = await createTestApp({ consumers: [] });
    run = t.app.get(PaymentRun);
    provider = t.app.get<MockPaymentProvider>(PaymentProvider);
    billing = await t.as('billing');
  });
  afterEach(() => {
    jest.restoreAllMocks();
    provider.failures = 'none';
  });
  afterAll(() => t.close());

  /** A customer with one invoice. */
  const invoiced = async (amountCents: number) => {
    const { id: customerId } = await t.createCustomer();
    await t.prisma.charge.create({
      data: {
        customerId,
        amountCents,
        type: 'storage',
        description: 'Storage',
        currency: 'USD',
        incurredAt: new Date(Date.now() - 1000),
      },
    });
    const { body } = await billing.post(`/api/billing/customers/${customerId}/invoices`);
    const { id }: InvoiceView = body;
    return { id, customerId, customer: await t.as('customer', customerId) };
  };

  const pay = (
    client: TestClient,
    invoiceId: string,
    amountCents: number,
    { key = randomUUID() as string, cardToken = GOOD_CARD.token as string } = {},
  ) =>
    client
      .post(`/api/invoices/${invoiceId}/payments`, { amountCents, cardToken })
      .set('Idempotency-Key', key);

  const invoice = async (id: string): Promise<InvoiceView> =>
    (await billing.get(`/api/invoices/${id}`).expect(200)).body;
  const paymentsOf = async (id: string): Promise<PaymentView[]> => {
    const { body } = await billing.get(`/api/invoices/${id}/payments`).expect(200);
    return (body as OffsetPage<PaymentView>).items;
  };
  const paidEvents = (id: string) =>
    t.prisma.outboxEvent.findMany({ where: { aggregateId: id, type: 'invoice.paid' } });
  /** The job, some time from now. */
  const runLater = (ms: number) => run.run(new Date(Date.now() + ms));

  it('pay an invoice in parts', async () => {
    const { id, customerId, customer } = await invoiced(1000);
    const { body: first } = await pay(customer, id, 400).expect(201);
    expect(first).toMatchObject({ status: 'pending', amountCents: 400, completedAt: null });
    expect(await invoice(id)).toMatchObject({ paidCents: 0, pendingCents: 400 });

    await runLater(0);
    expect(await invoice(id)).toMatchObject({
      status: 'issued',
      paidCents: 400,
      pendingCents: 0,
      paidAt: null,
    });
    expect(await paidEvents(id)).toEqual([]);

    await pay(customer, id, 600).expect(201);
    await runLater(0);
    const paid = await invoice(id);
    expect(paid).toMatchObject({
      status: 'paid',
      paidCents: 1000,
      pendingCents: 0,
      paidAt: expect.any(String),
    });
    expect(await paidEvents(id)).toMatchObject([
      { customerId, payload: { invoiceId: id, number: paid.number, paidAt: paid.paidAt } },
    ]);
    expect((await paymentsOf(id)).map((p) => [p.amountCents, p.status])).toEqual([
      [600, 'succeeded'],
      [400, 'succeeded'],
    ]);

    const refused = await pay(customer, id, 1).expect(409);
    expect(refused.body.error.code).toBe('invoice_paid');
    const rows = await t.prisma.payment.findMany({ where: { invoiceId: id } });
    expect(rows.map((row) => row.cardToken)).toEqual([null, null]);
    const audit = await t.prisma.auditLog.findMany({ where: { entityId: first.id } });
    expect(audit).toMatchObject([{ action: 'payment.created', actorId: customer.userId }]);
  });

  it('happen once, however often the same request arrives', async () => {
    const { id, customer } = await invoiced(1000);
    const key = randomUUID();
    const answers = await Promise.all([1, 2, 3].map(() => pay(customer, id, 400, { key })));
    expect(answers.map(({ status }) => status)).toEqual([201, 201, 201]);
    expect(new Set(answers.map(({ body }) => body.id)).size).toBe(1);
    await runLater(0);

    // The browser never got the answer and asks once more, long after it was paid.
    const late = await pay(customer, id, 400, { key }).expect(201);
    expect(late.body).toMatchObject({ id: answers[0]!.body.id, status: 'succeeded' });
    expect(await invoice(id)).toMatchObject({ paidCents: 400, pendingCents: 0 });

    const other = await pay(customer, id, 500, { key }).expect(409);
    expect(other.body.error.code).toBe('idempotency_key_reused');
  });

  it('need a key and an amount', async () => {
    const { id, customer } = await invoiced(1000);
    const path = `/api/invoices/${id}/payments`;
    const without = await customer
      .post(path, { amountCents: 100, cardToken: GOOD_CARD.token })
      .expect(422);
    expect(without.body.error.details).toMatchObject([{ path: 'idempotencyKey' }]);
    await customer.post(path).set('Idempotency-Key', randomUUID()).expect(422);
    for (const amount of [0, -100, 10.5]) await pay(customer, id, amount).expect(422);
    expect(await paymentsOf(id)).toEqual([]);
  });

  it('are never more than what is open, also when two start at the same moment', async () => {
    const { id, customer } = await invoiced(1000);
    const answers = await Promise.all([pay(customer, id, 700), pay(customer, id, 700)]);
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
    const refused = answers.find(({ status }) => status === 409)!;
    expect(refused.body.error).toMatchObject({
      code: 'amount_too_high',
      details: { openCents: 300 },
    });
    await runLater(0);
    expect(await invoice(id)).toMatchObject({ paidCents: 700, pendingCents: 0 });

    // The database refuses it as well.
    const tooMuch = { where: { id }, data: { pendingCents: 301 } };
    await expect(t.prisma.invoice.update(tooMuch)).rejects.toThrow();
  });

  it('that are declined leave the amount open', async () => {
    const { id, customer } = await invoiced(1000);
    await pay(customer, id, 1000, { cardToken: REFUSED_CARD.token }).expect(201);
    await runLater(0);
    expect(await paymentsOf(id)).toMatchObject([
      { status: 'failed', failureReason: 'The bank refused the card' },
    ]);
    expect(await invoice(id)).toMatchObject({ status: 'issued', paidCents: 0, pendingCents: 0 });

    await pay(customer, id, 1000).expect(201);
    await runLater(0);
    expect(await invoice(id)).toMatchObject({ status: 'paid' });
  });

  describe('without an answer from the provider', () => {
    /** What reaches the provider from now on, by payment. */
    const watchProvider = () => {
      const { mock } = jest.spyOn(provider, 'charge');
      return (paymentId: string) =>
        mock.calls.map(([payment]) => payment).filter(({ id }) => id === paymentId);
    };

    it('are asked for again with the same id, and their amount stays set aside', async () => {
      const triesOf = watchProvider();
      provider.failures = 'flaky';
      const { id, customer } = await invoiced(1000);
      const { body: payment } = await pay(customer, id, 1000).expect(201);

      await runLater(0);
      expect(await invoice(id)).toMatchObject({ paidCents: 0, pendingCents: 1000 });
      const second = await pay(customer, id, 1000).expect(409);
      expect(second.body.error.message).toContain('still under way');

      // Not at once: the first wait is 15 seconds.
      await runLater(10_000);
      expect(triesOf(payment.id)).toHaveLength(1);
      await runLater(20_000);
      expect(await invoice(id)).toMatchObject({ status: 'paid', paidCents: 1000 });
      expect(triesOf(payment.id)).toMatchObject([
        { attempt: 1, amountCents: 1000 },
        { attempt: 2, amountCents: 1000 },
      ]);
    });

    it('are repeated at least every hour', async () => {
      provider.failures = 'down';
      const { id, customer } = await invoiced(1000);
      const { body: payment } = await pay(customer, id, 1000).expect(201);
      const load = () => t.prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });

      let now = new Date();
      for (let i = 0; i < 12; i++) {
        await run.run(now);
        const next = (await load()).nextTryAt!;
        expect(next.getTime() - now.getTime()).toBeLessThanOrEqual(HOUR_MS);
        now = next;
      }
      expect(await load()).toMatchObject({
        status: 'pending',
        attempts: 12,
        lastError: 'Error: No answer from the provider',
      });

      provider.failures = 'none';
      await run.run(now);
      expect(await invoice(id)).toMatchObject({ status: 'paid' });
    });

    it('wait for a person when the provider may have forgotten the id', async () => {
      const triesOf = watchProvider();
      provider.failures = 'down';
      const { id, customer } = await invoiced(1000);
      const { body: payment } = await pay(customer, id, 1000).expect(201);
      const start = Date.now();
      await run.run(new Date(start));

      // Our own worker stops as well, so the next run comes a day later.
      provider.failures = 'none';
      await run.run(new Date(start + REPEAT_SAFE_MS));
      await run.run(new Date(start + 2 * REPEAT_SAFE_MS));
      expect(triesOf(payment.id)).toHaveLength(1);
      expect(await paymentsOf(id)).toMatchObject([{ status: 'pending' }]);
      expect(await invoice(id)).toMatchObject({ paidCents: 0, pendingCents: 1000 });
    });

    it('are sent when they are old but nobody asked the provider yet', async () => {
      const { id, customer } = await invoiced(1000);
      const { body: payment } = await pay(customer, id, 1000).expect(201);
      await runLater(2 * REPEAT_SAFE_MS);
      expect(await paymentsOf(id)).toMatchObject([{ id: payment.id, status: 'succeeded' }]);
    });

    it('keep an invoice from being overdue, until they are declined', async () => {
      const { id, customer } = await invoiced(1000);
      // Long ago, so that this leaves the invoices of other test files alone.
      const dueDate = new Date('2019-12-30');
      await t.prisma.invoice.update({ where: { id }, data: { dueDate } });
      const markOverdue = () =>
        t.app.get(InvoicesService).markOverdue(new Date('2019-12-31T08:00:00Z'));

      await pay(customer, id, 1000, { cardToken: REFUSED_CARD.token }).expect(201);
      await markOverdue();
      expect(await invoice(id)).toMatchObject({ status: 'issued' });
      await runLater(0);
      await markOverdue();
      expect(await invoice(id)).toMatchObject({ status: 'overdue' });
    });

    it('reach the provider once when two workers run at the same moment', async () => {
      const triesOf = watchProvider();
      const { id, customer } = await invoiced(1000);
      const { body: payment } = await pay(customer, id, 300).expect(201);
      await Promise.all([runLater(0), runLater(0), runLater(0)]);
      expect(triesOf(payment.id)).toHaveLength(1);

      // And a second answer for the same payment changes nothing.
      const again = { id: payment.id, invoiceId: id, amountCents: 300 };
      await t.app.get(PaymentsService).finish(again, { approved: true, providerId: 'mock' });
      expect(await invoice(id)).toMatchObject({ paidCents: 300, pendingCents: 0 });
    });
  });

  it('also work for an overdue invoice and a suspended customer', async () => {
    const { id, customerId, customer } = await invoiced(1000);
    await t.prisma.invoice.update({ where: { id }, data: { status: 'overdue' } });
    await t.prisma.customer.update({ where: { id: customerId }, data: { status: 'suspended' } });

    await pay(customer, id, 400).expect(201);
    await runLater(0);
    expect(await invoice(id)).toMatchObject({ status: 'overdue', paidCents: 400 });
    await pay(customer, id, 600).expect(201);
    await runLater(0);
    expect(await invoice(id)).toMatchObject({ status: 'paid' });
  });

  it('are closed to other customers, and billing staff only read them', async () => {
    const { id, customer } = await invoiced(1000);
    const { customer: stranger } = await invoiced(1000);
    await pay(customer, id, 100).expect(201);

    await pay(stranger, id, 100).expect(404);
    await stranger.get(`/api/invoices/${id}/payments`).expect(404);
    await pay(billing, id, 100).expect(403);
    await (await t.as('dispatcher')).get(`/api/invoices/${id}/payments`).expect(403);
    const { body } = await customer.get(`/api/invoices/${id}/payments`).expect(200);
    expect(body).toMatchObject({ total: 1, items: [{ invoiceId: id, amountCents: 100 }] });
    expect(body.items[0]).not.toHaveProperty('cardToken');
  });
});
