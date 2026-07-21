import { randomUUID } from 'node:crypto';
import { MessageProvider } from '../../src/modules/messages/message-provider';
import { MessageSender } from '../../src/modules/messages/message-sender';
import {
  MessagesService,
  type NewEmail,
  type NewMessage,
  type WithdrawFilter,
} from '../../src/modules/messages/messages.service';
import type { MockMessageProvider } from '../../src/modules/messages/mock-message-provider';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { createTestApp, type TestApp } from '../support/app';

describe('messages', () => {
  let t: TestApp;
  let provider: MockMessageProvider;
  beforeAll(async () => {
    t = await createTestApp();
    provider = t.app.get<MockMessageProvider>(MessageProvider);
  });
  afterEach(() => {
    provider.failures = 'none';
    jest.restoreAllMocks();
  });
  afterAll(() => t.close());

  const read = (id: string) => t.prisma.outboundMessage.findUniqueOrThrow({ where: { id } });

  /** Saves a message the way other modules do. */
  const queue = async (message: NewMessage) => {
    const template = `test.${randomUUID()}`;
    await t.app
      .get(PrismaService)
      .transaction((tx) => t.app.get(MessagesService).queue(tx, [{ ...message, template }]));
    return t.prisma.outboundMessage.findFirstOrThrow({ where: { template } });
  };
  const withdraw = (filter: WithdrawFilter) =>
    t.app.get(PrismaService).transaction((tx) => t.app.get(MessagesService).withdraw(tx, filter));
  const email = (changes: Partial<NewEmail> = {}): NewEmail => ({
    channel: 'email',
    recipient: `buyer-${randomUUID()}@test.example`,
    template: 'test',
    subject: 'SHP-1 was delivered',
    body: 'Hello Ada',
    ...changes,
  });

  const runJob = async () => {
    await t.jobs.tick('messages');
    await t.settle();
  };
  /** As if the wait before the next try were over. */
  const makeDue = (id: string) =>
    t.prisma.outboundMessage.update({ where: { id }, data: { sendAt: new Date(0) } });

  describe('sending', () => {
    it('sends a message once, also when two workers look at the same moment', async () => {
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) ids.push((await queue(email())).id);
      const send = jest.spyOn(provider, 'send');

      const sender = t.app.get(MessageSender);
      await Promise.all([sender.handle(), sender.handle()]);
      await runJob();

      const sent = send.mock.calls.map(([message]) => message.id);
      expect(sent.filter((id) => ids.includes(id)).sort()).toEqual([...ids].sort());
      const row = await read(ids[0]!);
      expect(row).toMatchObject({ status: 'sent', attempts: 1, providerId: `mock-${row.id}` });
      expect(row.sentAt).not.toBeNull();
    });

    it('waits longer than a minute after a failure, then tries again', async () => {
      const { id } = await queue(email());
      provider.failures = 'down';
      const start = Date.now();
      await runJob();

      const waiting = await read(id);
      expect(waiting).toMatchObject({
        status: 'queued',
        attempts: 1,
        lastError: 'The provider answered 503',
      });
      expect(waiting.sendAt.getTime()).toBeGreaterThanOrEqual(start + 60_000);

      provider.failures = 'none';
      await runJob();
      expect(await read(id)).toMatchObject({ status: 'queued', attempts: 1 });

      await makeDue(id);
      await runJob();
      expect(await read(id)).toMatchObject({ status: 'sent', attempts: 2, lastError: null });
    });

    it('gives up after eight tries', async () => {
      const { id } = await queue(email());
      await t.prisma.outboundMessage.update({ where: { id }, data: { attempts: 6 } });
      provider.failures = 'down';
      await runJob();
      expect(await read(id)).toMatchObject({ status: 'queued', attempts: 7 });

      for (let i = 0; i < 2; i++) {
        await makeDue(id);
        await runJob();
        expect(await read(id)).toMatchObject({ status: 'failed', attempts: 8 });
      }
    });

    it('does not try again when the provider rejects the recipient', async () => {
      const { id } = await queue(email({ recipient: 'bounce@test.example' }));
      await runJob();
      expect(await read(id)).toMatchObject({
        status: 'failed',
        attempts: 1,
        lastError: 'The recipient does not exist',
      });
    });

    it('sends nothing that was withdrawn, also when a try was under way', async () => {
      const userId = randomUUID();
      const { id } = await queue(email({ userId, secret: true }));
      const other = await queue(email({ userId: randomUUID() }));
      jest.spyOn(provider, 'send').mockImplementation(async (message) => {
        if (message.id !== id) return `mock-${message.id}`;
        await withdraw({ userId });
        throw new Error('The provider answered 503');
      });

      await runJob();
      expect(await read(id)).toMatchObject({ status: 'withdrawn', body: null });
      expect(await read(other.id)).toMatchObject({ status: 'sent' });
      await makeDue(id);
      await runJob();
      expect(await read(id)).toMatchObject({ status: 'withdrawn', sentAt: null });
    });

    it('says that a message was sent when it was withdrawn too late', async () => {
      const userId = randomUUID();
      const { id } = await queue(email({ userId }));
      jest.spyOn(provider, 'send').mockImplementation(async (message) => {
        if (message.id === id) await withdraw({ userId });
        return `mock-${message.id}`;
      });
      await runJob();
      expect(await read(id)).toMatchObject({ status: 'sent' });
    });
  });

  describe('quiet hours', () => {
    /** A zone where the hour is `hour` now. The sign is turned around: Etc/GMT-5 is UTC+5. */
    const zoneAt = (hour: number) => {
      const ahead = (hour - new Date().getUTCHours() + 24) % 24;
      return ahead <= 14 ? `Etc/GMT-${ahead}` : `Etc/GMT+${24 - ahead}`;
    };
    const text = (timeZone: string): NewMessage => ({
      channel: 'sms',
      recipient: '+12125550142',
      template: 'test',
      body: 'Haulboard: SHP-1 was delivered.',
      timeZone,
    });

    it('keeps a text until the night is over, without counting a try', async () => {
      const { id } = await queue(text(zoneAt(23)));
      await runJob();
      const row = await read(id);
      expect(row).toMatchObject({ status: 'queued', attempts: 0 });
      expect(row.sendAt.getTime()).toBeGreaterThan(Date.now() + 7 * 3_600_000);
    });

    it('counts a time zone that does not exist as a failure, so that support can see it', async () => {
      const { id } = await queue(text('Mars/Base'));
      await runJob();
      const row = await read(id);
      expect(row).toMatchObject({ status: 'queued', attempts: 1 });
      expect(row.lastError).toContain('Mars/Base');
    });

    it('sends a text during the day', async () => {
      const { id } = await queue(text(zoneAt(12)));
      await runJob();
      expect(await read(id)).toMatchObject({ status: 'sent' });
    });
  });

  describe('for support', () => {
    it('lists messages with filters that hold on every page', async () => {
      const admin = await t.as('admin');
      const recipient = `buyer-${randomUUID()}@test.example`;
      const ids: string[] = [];
      for (let i = 0; i < 3; i++) ids.unshift((await queue(email({ recipient }))).id);
      await queue(email());

      const url = `/api/admin/messages?recipient=${recipient.toUpperCase()}&status=queued&limit=2`;
      const first = await admin.get(url).expect(200);
      const second = await admin.get(`${url}&cursor=${first.body.nextCursor}`).expect(200);
      const items = [...first.body.items, ...second.body.items];
      expect(items.map((item) => item.id)).toEqual(ids);
      expect(items[0]).toMatchObject({ recipient, body: 'Hello Ada', attempts: 0, sentAt: null });
      expect(second.body.nextCursor).toBeNull();

      const failed = await admin.get(`/api/admin/messages?recipient=${recipient}&status=failed`);
      expect(failed.body.items).toEqual([]);
    });

    it('never shows a secret, and erases it once it is sent', async () => {
      const admin = await t.as('admin');
      const message = email({ body: 'https://app.haulboard.example/#token=abc', secret: true });
      const { id } = await queue(message);
      const listed = async () => {
        const { body } = await admin.get(`/api/admin/messages?recipient=${message.recipient}`);
        return body.items;
      };
      expect(await listed()).toEqual([expect.objectContaining({ id, body: null })]);

      const send = jest.spyOn(provider, 'send');
      await runJob();
      const delivered = send.mock.calls.find(([sent]) => sent.id === id);
      expect(delivered?.[0].body).toBe(message.body);
      expect(await read(id)).toMatchObject({ status: 'sent', body: null });
      expect(await listed()).toEqual([expect.objectContaining({ status: 'sent', body: null })]);
    });

    it('erases a secret that will never be sent as well', async () => {
      const { id } = await queue(email({ recipient: 'bounce@test.example', secret: true }));
      await runJob();
      expect(await read(id)).toMatchObject({ status: 'failed', body: null });
    });

    it('is closed to everyone but admins', async () => {
      const customer = await t.as('customer', (await t.createCustomer()).id);
      await customer.get('/api/admin/messages').expect(403);
      await (await t.as('dispatcher')).get('/api/admin/messages').expect(403);
      await t.anonymous().get('/api/admin/messages').expect(401);
    });
  });
});
