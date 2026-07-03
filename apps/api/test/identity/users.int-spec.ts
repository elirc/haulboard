import { randomUUID } from 'node:crypto';
import { createTestApp, TEST_PASSWORD, type TestApp, type TestClient } from '../support/app';

describe('user administration', () => {
  let t: TestApp;
  let admin: TestClient;
  beforeAll(async () => {
    t = await createTestApp();
    admin = await t.as('admin');
  });
  afterAll(() => t.close());

  const newEmail = () => `new-${randomUUID()}@test.example`;
  const signIn = (email: string, password = TEST_PASSWORD) =>
    t.anonymous().post('/api/auth/login').send({ email, password });
  const auditOf = (userId: string) =>
    t.prisma.auditLog.findMany({ where: { entityId: userId }, orderBy: { id: 'asc' } });

  it('is for admins only', async () => {
    const customer = await t.createCustomer();
    for (const client of [await t.as('dispatcher'), await t.as('customer', customer.id)]) {
      await client.get('/api/users').expect(403);
      await client.post('/api/users', { email: newEmail(), name: 'X', role: 'admin' }).expect(403);
      await client.post(`/api/users/${admin.userId}/disable`).expect(403);
    }
  });

  it('invites a user, who chooses a password and signs in', async () => {
    const email = newEmail();
    const { body } = await admin
      .post('/api/users', { email: email.toUpperCase(), name: 'New Person', role: 'warehouse' })
      .expect(201);
    expect(body.user).toMatchObject({ email, role: 'warehouse', state: 'pending' });
    expect(JSON.stringify(body)).not.toContain('scrypt');
    await signIn(email).expect(401);

    const token = new URL(body.setPasswordUrl).hash.replace('#token=', '');
    await t
      .anonymous()
      .post('/api/auth/set-password')
      .send({ token, password: TEST_PASSWORD })
      .expect(204);
    await signIn(email).expect(200);

    const user = await admin.get(`/api/users/${body.user.id}`).expect(200);
    expect(user.body.state).toBe('active');
    const audit = await auditOf(body.user.id);
    expect(audit.map(({ action, actorId }) => [action, actorId])).toEqual([
      ['user.invited', admin.userId],
      ['user.password_set', body.user.id],
    ]);
    expect(JSON.stringify(audit.map((entry) => entry.details))).not.toContain(token);
  });

  it('ties a customer login to an account that exists', async () => {
    const customer = await t.createCustomer();
    const invite = (customerId?: string) =>
      admin.post('/api/users', { email: newEmail(), name: 'Buyer', role: 'customer', customerId });

    const { body } = await invite(customer.id).expect(201);
    expect(body.user.customerId).toBe(customer.id);
    await invite().expect(422);
    const unknown = await invite(randomUUID()).expect(422);
    expect(unknown.body.error.details[0].path).toBe('customerId');
  });

  it('refuses a second user with the same email', async () => {
    const input = { email: newEmail(), name: 'Twin', role: 'billing' };
    await admin.post('/api/users', input).expect(201);
    const second = await admin.post('/api/users', input).expect(409);
    expect(second.body.error.code).toBe('email_taken');
  });

  it('changes a role, ends the sessions and writes down both roles', async () => {
    const user = await t.as('dispatcher');
    const { body } = await admin.put(`/api/users/${user.userId}/role`, { role: 'billing' });
    expect(body.role).toBe('billing');
    await user.get('/api/auth/me').expect(401);
    await signIn(user.email).expect(200);

    const [entry] = await auditOf(user.userId);
    expect(entry).toMatchObject({
      action: 'user.role_changed',
      actorId: admin.userId,
      details: { from: 'dispatcher', to: 'billing' },
    });
  });

  it('never turns a customer login into a staff login', async () => {
    const customer = await t.createCustomer();
    const user = await t.as('customer', customer.id);
    const res = await admin.put(`/api/users/${user.userId}/role`, { role: 'admin' }).expect(409);
    expect(res.body.error.code).toBe('customer_login');
    await user.get('/api/auth/me').expect(200);
  });

  it('disables a user at once and can enable them again', async () => {
    const user = await t.as('driver');
    await admin.post(`/api/users/${user.userId}/disable`).expect(200);
    const again = await admin.post(`/api/users/${user.userId}/disable`).expect(200);
    expect(again.body.state).toBe('disabled');
    await user.get('/api/auth/me').expect(401);
    await signIn(user.email).expect(401);
    await admin.post(`/api/users/${user.userId}/reset-password`).expect(409);

    await admin.post(`/api/users/${user.userId}/enable`).expect(200);
    await user.get('/api/auth/me').expect(401);
    await signIn(user.email).expect(200);
    const actions = (await auditOf(user.userId)).map((entry) => entry.action);
    expect(actions).toEqual(['user.disabled', 'user.enabled']);
  });

  it('resets a password: the old one and the sessions stop working', async () => {
    const user = await t.as('dispatcher');
    const { body } = await admin.post(`/api/users/${user.userId}/reset-password`).expect(200);
    expect(body.user.state).toBe('pending');
    await user.get('/api/auth/me').expect(401);
    await signIn(user.email).expect(401);
  });

  it('answers 404 for an id that does not exist', async () => {
    await admin.get(`/api/users/${randomUUID()}`).expect(404);
    await admin.post(`/api/users/${randomUUID()}/disable`).expect(404);
    await admin.get('/api/users/not-an-id').expect(404);
  });

  it('lists users with filters that hold on every page', async () => {
    const customer = await t.createCustomer();
    const word = randomUUID().slice(0, 8);
    for (const name of [`Ada ${word}`, `Ben ${word}`, `Cleo ${word}`, 'Somebody else']) {
      const invitation = { email: newEmail(), name, role: 'customer', customerId: customer.id };
      await admin.post('/api/users', invitation).expect(201);
    }
    const url = `/api/users?q=${word.toUpperCase()}&customerId=${customer.id}&state=pending&limit=2`;
    const first = await admin.get(url).expect(200);
    const second = await admin.get(`${url}&cursor=${first.body.nextCursor}`).expect(200);

    const names = [...first.body.items, ...second.body.items].map((user) => user.name);
    expect(names).toEqual([`Cleo ${word}`, `Ben ${word}`, `Ada ${word}`]);
    expect(second.body.nextCursor).toBeNull();
    const active = await admin.get(`/api/users?customerId=${customer.id}&state=active`);
    expect(active.body.items).toEqual([]);
  });

  describe('the last admin', () => {
    const otherAdmins: string[] = [];
    afterAll(async () => {
      await t.prisma.user.updateMany({
        where: { id: { in: otherAdmins } },
        data: { disabledAt: null },
      });
    });

    it('stays, even when two admins disable each other at the same moment', async () => {
      const one = await t.as('admin');
      const two = await t.as('admin');
      const enabledAdmins = { role: 'admin', disabledAt: null } as const;
      const others = await t.prisma.user.findMany({
        where: { ...enabledAdmins, id: { notIn: [one.userId, two.userId] } },
      });
      otherAdmins.push(...others.map((user) => user.id));
      await t.prisma.user.updateMany({
        where: { id: { in: otherAdmins } },
        data: { disabledAt: new Date() },
      });

      await Promise.all([
        one.post(`/api/users/${two.userId}/disable`),
        two.post(`/api/users/${one.userId}/disable`),
      ]);
      const left = await t.prisma.user.findMany({ where: enabledAdmins });
      expect(left).toHaveLength(1);

      const last = left[0]!.id === one.userId ? one : two;
      const refused = [
        await last.post(`/api/users/${last.userId}/disable`),
        await last.post(`/api/users/${last.userId}/reset-password`),
        await last.put(`/api/users/${last.userId}/role`, { role: 'dispatcher' }),
      ];
      for (const res of refused) {
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe('last_admin');
      }
      await last.get('/api/users').expect(200);
    });
  });
});
