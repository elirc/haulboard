import type { InvoiceLineView, InvoiceView } from '@haulboard/contracts';
import type { ChargeType, Invoice } from '@haulboard/db';
import { randomUUID } from 'node:crypto';
import { InvoiceRun } from '../../src/modules/billing/invoice-run';
import { InvoicesRepository } from '../../src/modules/billing/invoices.repository';
import { OutboxService } from '../../src/platform/outbox/outbox.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { createTestApp, type TestApp, type TestClient } from '../support/app';
import { bookedShipment } from '../support/shipments';

/**
 * A run takes the charges of every customer in the database. These tests happen in 2020, so
 * that it does not find the charges of other test files.
 */
const JANUARY = '2020-01-10T12:00:00Z';
const JANUARY_RUN = new Date('2020-02-02T00:00:00Z');
const FEBRUARY_RUN = new Date('2020-03-02T00:00:00Z');

describe('invoices', () => {
  let t: TestApp;
  let monthly: InvoiceRun;
  let billing: TestClient;

  beforeAll(async () => {
    t = await createTestApp({ consumers: [] });
    monthly = t.app.get(InvoiceRun);
    billing = await t.as('billing');
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => t.close());

  /** Below zero makes a credit. */
  const charge = async (
    customerId: string,
    amountCents: number,
    incurredAt = JANUARY,
    more: { type?: ChargeType; shipmentId?: string; description?: string } = {},
  ): Promise<string> => {
    const { id } = await t.prisma.charge.create({
      data: {
        customerId,
        amountCents,
        incurredAt: new Date(incurredAt),
        type: amountCents < 0 ? 'adjustment' : 'storage',
        description: 'Something',
        currency: 'USD',
        ...more,
      },
    });
    return id;
  };

  const customerWith = async (...amounts: number[]): Promise<string> => {
    const { id } = await t.createCustomer();
    for (const amount of amounts) await charge(id, amount);
    return id;
  };

  const invoicesOf = (customerId: string): Promise<Invoice[]> =>
    t.prisma.invoice.findMany({ where: { customerId }, orderBy: { number: 'asc' } });
  const totalsOf = async (customerId: string) =>
    (await invoicesOf(customerId)).map((invoice) => invoice.totalCents);

  /** Every number of 2020 from 1 up, whichever test made it. */
  const expectNoGaps = async () => {
    const rows = await t.prisma.invoice.findMany({
      where: { number: { startsWith: 'INV-2020-' } },
    });
    const numbers = rows.map(({ number }) => Number(number.slice(-6))).sort((a, b) => a - b);
    expect(numbers).toEqual(numbers.map((_, index) => index + 1));
    const counter = await t.prisma.invoiceCounter.findUniqueOrThrow({ where: { year: 2020 } });
    expect(counter.lastNumber).toBe(numbers.length);
  };

  const issueNow = (customerId: string, client = billing) =>
    client.post(`/api/billing/customers/${customerId}/invoices`);

  describe('every month', () => {
    it('collect the charges of a customer up to the end of the month', async () => {
      const { id: customerId } = await t.createCustomer('Fernwood Kitchenware');
      const taken = [
        await charge(customerId, 1000),
        await charge(customerId, 125),
        await charge(customerId, -100, '2020-01-31T23:59:59.999Z'),
      ];
      const next = await charge(customerId, 700, '2020-02-01T00:00:00Z');

      // The first of the month is for deliveries that carriers report late.
      await monthly.run(new Date('2020-02-01T23:59:59Z'));
      expect(await invoicesOf(customerId)).toEqual([]);
      await monthly.run(JANUARY_RUN);

      const [invoice, ...others] = await invoicesOf(customerId);
      expect(others).toEqual([]);
      expect(invoice).toMatchObject({
        number: expect.stringMatching(/^INV-2020-\d{6}$/),
        billingName: 'Fernwood Kitchenware',
        currency: 'USD',
        totalCents: 1025,
        status: 'issued',
        periodEnd: new Date('2020-02-01T00:00:00Z'),
        // 30 days, in a year with a 29 February.
        dueDate: new Date('2020-03-03T00:00:00Z'),
      });
      const { id, number } = invoice!;
      const lines = await t.prisma.charge.findMany({ where: { invoiceId: id } });
      expect(lines.map((line) => line.id).sort()).toEqual(taken.sort());
      expect(await t.prisma.charge.findUniqueOrThrow({ where: { id: next } })).toMatchObject({
        invoiceId: null,
      });

      const events = await t.prisma.outboxEvent.findMany({ where: { aggregateId: id } });
      expect(events).toMatchObject([
        {
          type: 'invoice.issued',
          customerId,
          payload: { invoiceId: id, number, totalCents: 1025, dueDate: '2020-03-03' },
        },
      ]);
    });

    it('have each charge once and no gap in the numbers, also with three runs at once', async () => {
      const customerIds: string[] = [];
      for (let i = 0; i < 6; i++) customerIds.push(await customerWith(1000, 200, 30));

      await Promise.all([1, 2, 3].map(() => monthly.run(JANUARY_RUN)));
      await monthly.run(JANUARY_RUN);

      for (const customerId of customerIds) expect(await totalsOf(customerId)).toEqual([1230]);
      await expectNoGaps();
    });

    it('leave a charge that arrives later for the next month', async () => {
      const customerId = await customerWith(1000);
      await monthly.run(JANUARY_RUN);

      await charge(customerId, 45, '2020-01-31T23:00:00Z');
      await monthly.run(new Date('2020-02-03T00:00:00Z'));
      expect(await totalsOf(customerId)).toEqual([1000]);

      await charge(customerId, 200, '2020-02-10T08:00:00Z');
      await monthly.run(FEBRUARY_RUN);
      expect(await totalsOf(customerId)).toEqual([1000, 245]);
    });

    it('wait while the credits are larger than the charges', async () => {
      const customerId = await customerWith(1000, -1500);
      await monthly.run(JANUARY_RUN);
      expect(await totalsOf(customerId)).toEqual([]);
      const refused = await issueNow(customerId).expect(409);
      expect(refused.body.error.code).toBe('nothing_to_invoice');

      await charge(customerId, 2000, '2020-02-10T08:00:00Z');
      await monthly.run(FEBRUARY_RUN);
      expect(await totalsOf(customerId)).toEqual([1500]);
    });

    it('do not stop at a customer who fails, and give the number back', async () => {
      const customerIds = [await customerWith(100), await customerWith(100)];
      const count = async () => (await Promise.all(customerIds.map(totalsOf))).flat().length;
      jest
        .spyOn(t.app.get(OutboxService), 'publish')
        .mockRejectedValueOnce(new Error('Connection lost'));

      await expect(monthly.run(JANUARY_RUN)).rejects.toThrow('Could not invoice 1 of');
      expect(await count()).toBe(1);
      await expectNoGaps();

      await monthly.run(JANUARY_RUN);
      expect(await count()).toBe(2);
      await expectNoGaps();
    });

    it('are overdue from the day after the due date', async () => {
      const customerId = await customerWith(1000);
      await t.prisma.customer.update({
        where: { id: customerId },
        data: { paymentTermsDays: 10 },
      });
      await monthly.run(JANUARY_RUN);
      const statusAt = async (now: string) => {
        await monthly.run(new Date(now));
        return (await invoicesOf(customerId)).map(({ status }) => status);
      };
      expect(await statusAt('2020-02-12T23:59:59Z')).toEqual(['issued']);
      expect(await statusAt('2020-02-13T00:00:00Z')).toEqual(['overdue']);

      const list = async (status: string) =>
        (await billing.get(`/api/invoices?customerId=${customerId}&status=${status}`).expect(200))
          .body.total;
      expect([await list('overdue'), await list('issued')]).toEqual([1, 0]);
    });
  });

  describe('on request', () => {
    it('take everything up to now, once', async () => {
      const customerId = await customerWith(1000);
      await charge(customerId, 50, new Date().toISOString());
      const invoice: InvoiceView = (await issueNow(customerId).expect(201)).body;
      expect(invoice).toMatchObject({ customerId, totalCents: 1050, status: 'issued' });
      expect(invoice.number).toMatch(`INV-${new Date().getUTCFullYear()}-`);

      const again = await issueNow(customerId).expect(409);
      expect(again.body.error.code).toBe('nothing_to_invoice');
      const audit = await t.prisma.auditLog.findMany({ where: { entityId: invoice.id } });
      expect(audit).toMatchObject([
        { action: 'invoice.issued', actorId: billing.userId, customerId },
      ]);
    });

    it('make one invoice when two people ask at the same moment', async () => {
      const customerId = await customerWith(1000, 200, 30);
      const answers = await Promise.all([
        issueNow(customerId),
        issueNow(customerId),
        issueNow(customerId),
      ]);
      expect(answers.map(({ status }) => status).sort()).toEqual([201, 409, 409]);
      expect(await totalsOf(customerId)).toEqual([1230]);
    });

    it('share the charges with a monthly run at the same moment', async () => {
      const customerIds: string[] = [];
      for (let i = 0; i < 4; i++) {
        const customerId = await customerWith(1000);
        await charge(customerId, 200, '2020-02-01T08:00:00Z');
        customerIds.push(customerId);
      }
      const [, ...answers] = await Promise.all([
        monthly.run(JANUARY_RUN),
        ...customerIds.map((customerId) => issueNow(customerId)),
      ]);
      expect(answers.map(({ status }) => status)).toEqual([201, 201, 201, 201]);

      // One invoice when the request came first. Otherwise January has its own.
      for (const customerId of customerIds) {
        const charges = await t.prisma.charge.findMany({ where: { customerId } });
        const invoices = await invoicesOf(customerId);
        const linesOf = (invoice: Invoice) => charges.filter((c) => c.invoiceId === invoice.id);
        expect(invoices.flatMap(linesOf)).toHaveLength(2);
        for (const invoice of invoices) {
          const sum = linesOf(invoice).reduce((total, line) => total + line.amountCents, 0);
          expect(invoice.totalCents).toBe(sum);
        }
      }
      await expectNoGaps();
    });

    it('do not take a charge from another invoice', async () => {
      const customerId = await customerWith(1000);
      const { id }: InvoiceView = (await issueNow(customerId).expect(201)).body;
      const first = await t.prisma.invoice.findUniqueOrThrow({ where: { id } });
      const line = await t.prisma.charge.findFirstOrThrow({ where: { invoiceId: id } });

      const second = { ...first, id: randomUUID(), number: 'INV-2020-999999' };
      const create = t.app
        .get(PrismaService)
        .transaction((tx) => t.app.get(InvoicesRepository).create(second, [line.id], tx));
      await expect(create).rejects.toThrow('Only 0 of 1 charges');
      expect(await totalsOf(customerId)).toEqual([1000]);
    });

    it('are for billing staff to ask for', async () => {
      const customerId = await customerWith(1000);
      for (const client of [await t.as('customer', customerId), await t.as('dispatcher')]) {
        await issueNow(customerId, client).expect(403);
      }
      await issueNow(randomUUID()).expect(404);
      expect(await invoicesOf(customerId)).toEqual([]);
    });
  });

  it('are closed to other customers', async () => {
    const [ours, theirs] = [await customerWith(1000), await customerWith(2000)];
    const { id }: InvoiceView = (await issueNow(ours).expect(201)).body;
    const { id: foreign }: InvoiceView = (await issueNow(theirs).expect(201)).body;
    const customer = await t.as('customer', ours);

    for (const query of ['', `?customerId=${theirs}`]) {
      const { body } = await customer.get(`/api/invoices${query}`).expect(200);
      expect(body.items.map((invoice: InvoiceView) => invoice.id)).toEqual([id]);
    }
    for (const path of ['', '/lines', '/lines.csv']) {
      await customer.get(`/api/invoices/${id}${path}`).expect(200);
      await customer.get(`/api/invoices/${foreign}${path}`).expect(404);
    }
    await (await t.as('dispatcher')).get('/api/invoices').expect(403);

    // The database refuses it as well.
    const { id: chargeId } = await t.prisma.charge.findFirstOrThrow({ where: { invoiceId: id } });
    const move = { where: { id: chargeId }, data: { invoiceId: foreign } };
    await expect(t.prisma.charge.update(move)).rejects.toThrow();
  });

  it('list their lines by shipment, as pages and as one CSV file', async () => {
    const { id: customerId } = await t.createCustomer();
    const { id: shipmentId, reference } = await bookedShipment(t, customerId);
    await t.prisma.shipment.update({ where: { id: shipmentId }, data: { customerRef: 'PO-7' } });
    const delivered = '2020-01-20T09:00:00Z';
    await charge(customerId, -250, '2020-01-25T09:00:00Z', { description: 'Late, sorry' });
    await charge(customerId, 125, delivered, { type: 'fuel', shipmentId, description: 'Fuel' });
    await charge(customerId, 1000, delivered, { type: 'base', shipmentId, description: 'Road' });
    const { id, number }: InvoiceView = (await issueNow(customerId).expect(201)).body;

    const lines = async (query: string): Promise<{ items: InvoiceLineView[]; total: number }> =>
      (await billing.get(`/api/invoices/${id}/lines?pageSize=2&${query}`).expect(200)).body;
    const [first, second] = [await lines('page=1'), await lines('page=2')];
    expect(first.total).toBe(3);
    expect(first.items).toMatchObject([
      { type: 'base', shipment: { id: shipmentId, reference, customerRef: 'PO-7' } },
      { type: 'fuel', amountCents: 125 },
    ]);
    expect(second.items).toMatchObject([{ type: 'adjustment', shipment: null }]);

    const csv = await billing.get(`/api/invoices/${id}/lines.csv`).expect(200);
    expect(csv.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(csv.headers['content-disposition']).toBe(`attachment; filename="${number}.csv"`);
    expect(csv.text.split('\r\n')).toEqual([
      'Shipment,Customer reference,Date,Type,Description,Amount,Currency',
      `${reference},PO-7,2020-01-20,base,Road,10.00,USD`,
      `${reference},PO-7,2020-01-20,fuel,Fuel,1.25,USD`,
      ',,2020-01-25,adjustment,"Late, sorry",-2.50,USD',
      '',
    ]);
  });
});
