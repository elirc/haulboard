import { randomUUID } from 'node:crypto';
import { createTestApp, type TestApp } from '../support/app';

const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);

describe('housekeeping', () => {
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

  it('deletes events a week after they were published, and never before', async () => {
    const type = `test.${randomUUID()}`;
    const event = (name: string, occurredAt: Date, publishedAt: Date | null) => ({
      type,
      aggregateType: 'test',
      aggregateId: name,
      payload: {},
      occurredAt,
      publishedAt,
    });
    await t.prisma.outboxEvent.createMany({
      data: [
        event('old', daysAgo(8), daysAgo(7.1)),
        event('recent', daysAgo(8), daysAgo(6.9)),
        event('stuck', daysAgo(90), null),
      ],
    });

    await run();
    const left = await t.prisma.outboxEvent.findMany({ where: { type }, orderBy: { id: 'asc' } });
    expect(left.map((row) => row.aggregateId)).toEqual(['recent', 'stuck']);
    await t.prisma.outboxEvent.deleteMany({ where: { type } });
  });

  it('deletes markers after 30 days, also when there are more than fit in one batch', async () => {
    const consumer = `test-${randomUUID()}`;
    await t.prisma.processedEvent.createMany({
      data: Array.from({ length: 2300 }, (_, i) => ({
        consumer,
        eventId: BigInt(i),
        // The last 100 are still needed.
        processedAt: daysAgo(i < 2200 ? 30.1 : 29.9),
      })),
    });

    await run();
    const left = await t.prisma.processedEvent.aggregate({
      where: { consumer },
      _count: true,
      _min: { eventId: true },
    });
    expect(left).toEqual({ _count: 100, _min: { eventId: 2200n } });
    await t.prisma.processedEvent.deleteMany({ where: { consumer } });
  });

  it('deletes sessions and links that have expired, and leaves the others working', async () => {
    const admin = await t.as('admin');
    const client = await t.as('dispatcher');
    const [expired, open] = [await t.as('billing'), await t.as('billing')];
    await t.prisma.session.create({
      data: { userId: client.userId, tokenHash: randomUUID(), expiresAt: daysAgo(0.01) },
    });
    for (const { userId } of [expired, open]) {
      await admin.post(`/api/users/${userId}/reset-password`).expect(200);
    }
    await t.prisma.passwordToken.update({
      where: { userId: expired.userId },
      data: { expiresAt: daysAgo(0.01) },
    });

    await run();
    expect(await t.prisma.session.count({ where: { userId: client.userId } })).toBe(1);
    await client.get('/api/auth/me').expect(200);
    const links = await t.prisma.passwordToken.findMany({
      where: { userId: { in: [expired.userId, open.userId] } },
    });
    expect(links.map((link) => link.userId)).toEqual([open.userId]);
  });
});
