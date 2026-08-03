import { randomUUID } from 'node:crypto';
import { createTestApp, type TestApp } from '../support/app';

const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);

describe('clean-up of what carriers leave behind', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  const run = async () => {
    await t.jobs.tick('housekeeping');
    await t.jobs.drain();
    expect(t.jobs.failed).toEqual([]);
  };

  it('deletes calls after 30 days', async () => {
    const correlationId = `test_${randomUUID()}`;
    const call = (operation: string, startedAt: Date) => ({
      carrierId: 'pronghorn',
      operation,
      attempt: 1,
      outcome: 'ok' as const,
      durationMs: 12,
      correlationId,
      startedAt,
    });
    await t.prisma.carrierCall.createMany({
      data: [call('old', daysAgo(30.1)), call('recent', daysAgo(29.9))],
    });

    await run();
    const left = await t.prisma.carrierCall.findMany({ where: { correlationId } });
    expect(left.map(({ operation }) => operation)).toEqual(['recent']);
  });

  it('keeps failed receipts longer, and pending ones for as long as it takes', async () => {
    const correlationId = `test_${randomUUID()}`;
    const receipt = (status: 'pending' | 'processed' | 'failed', age: number) => ({
      carrierId: 'pronghorn',
      headers: {},
      body: `${status} for ${age} days`,
      status,
      correlationId,
      receivedAt: daysAgo(age),
    });
    await t.prisma.inboundWebhookReceipt.createMany({
      data: [
        receipt('processed', 31),
        receipt('processed', 29),
        receipt('failed', 91),
        receipt('failed', 89),
        receipt('pending', 91),
      ],
    });

    await run();
    const left = await t.prisma.inboundWebhookReceipt.findMany({
      where: { correlationId },
      orderBy: { id: 'asc' },
    });
    expect(left.map(({ body }) => body)).toEqual([
      'processed for 29 days',
      'failed for 89 days',
      'pending for 91 days',
    ]);
    await t.prisma.inboundWebhookReceipt.deleteMany({ where: { correlationId } });
  });
});
