import type { Webhook, WebhookWithSecret } from '@haulboard/contracts';
import { randomUUID } from 'node:crypto';
import { APP_CONFIG, type AppConfig } from '../../src/config/config';
import { WebhookTargets } from '../../src/modules/webhooks/webhook-targets';
import { createTestApp, type TestApp, type TestClient } from '../support/app';

describe('webhook subscriptions', () => {
  let t: TestApp;
  let customerId: string;
  let customer: TestClient;
  beforeAll(async () => {
    t = await createTestApp({ consumers: ['webhooks'] });
  });
  beforeEach(async () => {
    ({ id: customerId } = await t.createCustomer());
    customer = await t.as('customer', customerId);
  });
  afterAll(() => t.close());

  const input = {
    url: 'http://127.0.0.1:9/hook?token=abc',
    eventTypes: ['shipment.booked', 'shipment.delivered'],
  };
  const create = async (changes: object = {}): Promise<WebhookWithSecret> => {
    const { body } = await customer.post('/api/webhooks', { ...input, ...changes }).expect(201);
    return body;
  };

  it('shows the secret when it is made, and never again', async () => {
    const { secret, ...webhook } = await create({ description: 'Our shop' });
    expect(secret).toMatch(/^hbws_/);
    expect(webhook).toMatchObject({
      ...input,
      customerId,
      description: 'Our shop',
      status: 'active',
      failingSince: null,
    });

    const one = await customer.get(`/api/webhooks/${webhook.id}`).expect(200);
    const list = await customer.get('/api/webhooks').expect(200);
    const changed = await customer
      .patch(`/api/webhooks/${webhook.id}`, { description: null })
      .expect(200);
    expect(one.body).toEqual(webhook);
    expect(list.body).toEqual({ items: [webhook], nextCursor: null });
    expect(changed.body).toEqual({ ...webhook, description: null });

    // The audit log has neither the secret nor the token in the URL.
    const audit = await t.prisma.auditLog.findMany({ where: { entityId: webhook.id } });
    expect(audit.map((entry) => entry.action).sort()).toEqual([
      'webhook.created',
      'webhook.updated',
    ]);
    expect(JSON.stringify(audit.map((entry) => entry.details))).not.toMatch(/hbws_|token/);
  });

  it('says what a pause means, for as long as it lasts', async () => {
    const { id, notice } = await create();
    expect(notice).toBeNull();
    const change = (status: string) =>
      customer.patch(`/api/webhooks/${id}`, { status }).expect(200);
    const paused = await change('paused');
    expect(paused.body.notice).toContain('are not sent, also not later');
    expect((await change('active')).body.notice).toBeNull();
  });

  it('hides the webhooks of another customer', async () => {
    const { id } = await create();
    const other = await t.as('customer', (await t.createCustomer()).id);
    const url = `/api/webhooks/${id}`;
    await other.get(url).expect(404);
    await other.patch(url, { status: 'paused' }).expect(404);
    await other.post(`${url}/rotate-secret`).expect(404);
    await other.post(`${url}/test`).expect(404);
    await other.get(`${url}/deliveries`).expect(404);
    await other.delete(url).expect(404);
    expect((await other.get('/api/webhooks').expect(200)).body.items).toEqual([]);
    expect((await customer.get(url).expect(200)).body.status).toBe('active');
  });

  it('lets a customer choose no other account, and makes an admin name one', async () => {
    const other = await t.createCustomer();
    expect(await create({ customerId: other.id })).toMatchObject({ customerId });

    const admin = await t.as('admin');
    await admin.post('/api/webhooks', input).expect(403);
    await admin.post('/api/webhooks', { ...input, customerId: randomUUID() }).expect(404);
    await admin.post('/api/webhooks', { ...input, customerId: other.id }).expect(201);
    const { body } = await admin.get(`/api/webhooks?customerId=${other.id}`).expect(200);
    expect(body.items.map((webhook: Webhook) => webhook.customerId)).toEqual([other.id]);

    const dispatcher = await t.as('dispatcher');
    await dispatcher.get('/api/webhooks').expect(403);
  });

  it.each([
    [{ url: 'hooks.customer.example' }, 'url'],
    [{ url: 'ftp://hooks.customer.example/' }, 'url'],
    [{ url: 'http://user:pass@127.0.0.1/' }, 'url'],
    [{ eventTypes: [] }, 'eventTypes'],
    [{ eventTypes: ['stock.low'] }, 'eventTypes.0'],
  ])('refuses %j', async (changes, path) => {
    const { body } = await customer.post('/api/webhooks', { ...input, ...changes }).expect(422);
    expect(body.error.details[0].path).toBe(path);
  });

  it('stops at 20 for one account', async () => {
    for (let i = 0; i < 20; i++) await create();
    const { body } = await customer.post('/api/webhooks', input).expect(409);
    expect(body.error.code).toBe('too_many_webhooks');
  });

  it('keeps the old secret for a day, unless it has to go now', async () => {
    const { id, secret: first } = await create();
    const rotate = async (options?: object): Promise<string> => {
      const { body } = await customer
        .post(`/api/webhooks/${id}/rotate-secret`, options)
        .expect(200);
      return body.secret;
    };
    const read = () => t.prisma.webhookSubscription.findUniqueOrThrow({ where: { id } });

    const second = await rotate();
    expect(second).not.toBe(first);
    const row = await read();
    expect(row).toMatchObject({ secret: second, previousSecret: first });
    const hoursLeft = (row.previousSecretUntil!.getTime() - Date.now()) / 3_600_000;
    expect(Math.round(hoursLeft)).toBe(24);

    const { body } = await customer.post(`/api/webhooks/${id}/rotate-secret`).expect(409);
    expect(body.error.code).toBe('secret_just_changed');
    expect(await read()).toMatchObject({ secret: second, previousSecret: first });

    const third = await rotate({ dropOld: true });
    expect(await read()).toMatchObject({
      secret: third,
      previousSecret: null,
      previousSecretUntil: null,
    });
  });

  it('counts one of two clicks at the same moment, and shows the secret that was kept', async () => {
    const { id, secret: first } = await create();
    const click = () => customer.post(`/api/webhooks/${id}/rotate-secret`);
    const answers = await Promise.all([click(), click()]);
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
    const { body } = answers.find(({ status }) => status === 200)!;
    expect(await t.prisma.webhookSubscription.findUnique({ where: { id } })).toMatchObject({
      secret: body.secret,
      previousSecret: first,
    });
  });

  describe('as in production', () => {
    let config: AppConfig;
    beforeEach(() => {
      config = t.app.get<AppConfig>(APP_CONFIG);
      config.WEBHOOK_TARGETS = 'public';
    });
    afterEach(() => {
      config.WEBHOOK_TARGETS = 'any';
      jest.restoreAllMocks();
    });
    const leadsTo = (address: string) =>
      jest.spyOn(t.app.get(WebhookTargets), 'resolve').mockResolvedValue([{ address, family: 4 }]);

    it('accepts a public https address only, also when it is changed later', async () => {
      const url = 'https://hooks.customer.example/';
      leadsTo('10.0.0.5');
      await customer.post('/api/webhooks', { ...input, url }).expect(422);

      leadsTo('1.1.1.1');
      await customer.post('/api/webhooks', input).expect(422);
      const { id } = await create({ url });
      await customer.patch(`/api/webhooks/${id}`, { url: 'http://127.0.0.1/' }).expect(422);

      leadsTo('169.254.169.254');
      await customer.patch(`/api/webhooks/${id}`, { url: `${url}new` }).expect(422);
      expect((await customer.get(`/api/webhooks/${id}`).expect(200)).body.url).toBe(url);
    });
  });
});
