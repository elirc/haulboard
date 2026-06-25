import type { DomainEvent } from '@haulboard/contracts';
import { randomUUID } from 'node:crypto';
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

  const event = (id = randomUUID()) => ({
    type: 'shipment.created' as const,
    aggregate: { type: 'shipment', id },
    payload: { reference: 'SHP-TEST' },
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

  it('runs a consumer once per event, and again if the first try failed', async () => {
    const consumers = t.app.get(EventConsumers);
    const { id } = await t.prisma.outboxEvent.create({
      data: { type: 'shipment.created', aggregateType: 'shipment', aggregateId: 'x', payload: {} },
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
