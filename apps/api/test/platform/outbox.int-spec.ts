import type { DomainEvent } from '@haulboard/contracts';
import { randomUUID } from 'node:crypto';
import { ProcessorRegistry } from '../../src/platform/jobs/processor-registry';
import { EventConsumers } from '../../src/platform/outbox/event-consumers';
import { OutboxRelay } from '../../src/platform/outbox/outbox-relay';
import { OutboxService } from '../../src/platform/outbox/outbox.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { createTestApp, type TestApp } from '../support/app';

describe('outbox', () => {
  let t: TestApp;
  let outbox: OutboxService;
  let prisma: PrismaService;

  beforeAll(async () => {
    t = await createTestApp();
    outbox = t.app.get(OutboxService);
    prisma = t.app.get(PrismaService);
    await t.settle();
  });
  afterAll(() => t.close());

  const place = { city: 'Chicago', region: 'IL', postalCode: '60607', country: 'US' };
  const event = (id = randomUUID()) => ({
    type: 'shipment.created' as const,
    aggregate: { type: 'shipment', id },
    payload: { reference: 'SHP-TEST', origin: place, destination: place },
  });

  it('drops the event when the change is rolled back', async () => {
    const id = randomUUID();
    await expect(
      prisma.transaction(async (tx) => {
        await outbox.publish(tx, event(id));
        throw new Error('change failed');
      }),
    ).rejects.toThrow('change failed');
    expect(await t.prisma.outboxEvent.count({ where: { aggregateId: id } })).toBe(0);
  });

  it('relays each event once, even with two relays running', async () => {
    const ids = Array.from({ length: 20 }, () => randomUUID());
    await prisma.transaction(async (tx) => {
      for (const id of ids) await outbox.publish(tx, event(id));
    });
    const relay = t.app.get(OutboxRelay);
    const moved = await Promise.all([relay.relayBatch(), relay.relayBatch()]);
    expect(moved[0]! + moved[1]!).toBe(20);
    expect(await relay.relayBatch()).toBe(0);
  });

  it('carries an event from publish() to a consumer', async () => {
    const seen: DomainEvent[] = [];
    t.app.get(EventConsumers).register({
      name: 'outbox-test',
      events: ['stock.low'],
      handle: async (incoming) => {
        seen.push(incoming);
      },
    });
    await t.app.get(ProcessorRegistry).startAll();

    const skuId = randomUUID();
    await prisma.transaction((tx) =>
      outbox.publish(tx, {
        type: 'stock.low',
        aggregate: { type: 'sku', id: skuId },
        payload: { skuId, available: 2, threshold: 5 },
      }),
    );
    await t.settle();

    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      type: 'stock.low',
      publicId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      payload: { skuId, available: 2, threshold: 5 },
    });
  });

  it('runs a consumer once per event, and again if the first try failed', async () => {
    const consumers = t.app.get(EventConsumers);
    const { id } = await t.prisma.outboxEvent.create({
      data: {
        type: 'shipment.created',
        aggregateType: 'shipment',
        aggregateId: 'x',
        payload: {},
        publishedAt: new Date(),
      },
    });
    const incoming = { id: id.toString() } as DomainEvent;
    const work = jest
      .fn()
      .mockRejectedValueOnce(new Error('try again'))
      .mockResolvedValue(undefined);

    await expect(consumers.once('test', incoming, work)).rejects.toThrow('try again');
    expect(await consumers.once('test', incoming, work)).toBe(true);
    expect(await consumers.once('test', incoming, work)).toBe(false);
    expect(work).toHaveBeenCalledTimes(2);
  });
});
