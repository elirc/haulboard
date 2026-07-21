import { randomUUID } from 'node:crypto';
import type { Response, Test } from 'supertest';
import { createTestApp, TEST_PASSWORD, type TestApp, type TestClient } from '../support/app';

const NEW_PASSWORD = 'a different long password';

describe('passwords', () => {
  let t: TestApp;
  let admin: TestClient;
  beforeAll(async () => {
    t = await createTestApp();
    admin = await t.as('admin');
  });
  afterAll(() => t.close());

  const signIn = (email: string, password: string, address = '198.51.100.1') =>
    t.anonymous().post('/api/auth/login').set('X-Forwarded-For', address).send({ email, password });
  const setPassword = (token: string, password = NEW_PASSWORD) =>
    t.anonymous().post('/api/auth/set-password').send({ token, password });
  const tokenIn = (body: { setPasswordUrl: string }) =>
    new URL(body.setPasswordUrl).hash.replace('#token=', '');
  const reset = async (userId: string) => {
    const res = await admin.post(`/api/users/${userId}/reset-password`).expect(200);
    return tokenIn(res.body);
  };

  describe('links', () => {
    it('work once, and only the hash is stored', async () => {
      const user = await t.as('billing');
      const token = await reset(user.userId);
      const stored = await t.prisma.passwordToken.findUniqueOrThrow({
        where: { userId: user.userId },
      });
      expect(stored.tokenHash).not.toContain(token);

      const [a, b] = await Promise.all([setPassword(token), setPassword(token)]);
      expect([a.status, b.status].sort()).toEqual([204, 422]);
      await setPassword(token).expect(422);
      await signIn(user.email, NEW_PASSWORD).expect(200);
    });

    it('also reach the user by email, and support cannot read them', async () => {
      const user = await t.as('billing');
      const token = await reset(user.userId);
      const find = () =>
        t.prisma.outboundMessage.findFirstOrThrow({ where: { recipient: user.email } });
      const email = await find();
      expect(email).toMatchObject({ template: 'user.password_reset', userId: user.userId });
      expect(email.body).toContain(`/set-password#token=${token}`);

      const { body } = await admin
        .get(`/api/admin/messages?recipient=${encodeURIComponent(user.email)}`)
        .expect(200);
      expect(body.items).toHaveLength(1);
      expect(JSON.stringify(body)).not.toContain(token);

      await t.jobs.tick('messages');
      await t.settle();
      expect(await find()).toMatchObject({ status: 'sent', body: null });
    });

    it('are taken back from the queue when they stop working before they were sent', async () => {
      const user = await t.as('billing');
      const emails = () =>
        t.prisma.outboundMessage.findMany({
          where: { recipient: user.email },
          orderBy: { createdAt: 'asc' },
        });
      await reset(user.userId);
      const newest = await reset(user.userId);
      expect(await emails()).toMatchObject([
        { status: 'withdrawn', body: null },
        { status: 'queued', body: expect.stringContaining(newest) },
      ]);

      await admin.post(`/api/users/${user.userId}/disable`).expect(200);
      expect(await emails()).toMatchObject([
        { status: 'withdrawn', body: null },
        { status: 'withdrawn', body: null },
      ]);
    });

    it('stop working when there is a newer one, or after 72 hours', async () => {
      const { userId } = await t.as('billing');
      const first = await reset(userId);
      const second = await reset(userId);
      await setPassword(first).expect(422);

      const { expiresAt } = await t.prisma.passwordToken.findUniqueOrThrow({ where: { userId } });
      const hours = (expiresAt.getTime() - Date.now()) / 3_600_000;
      expect(hours).toBeGreaterThan(71);
      expect(hours).toBeLessThanOrEqual(72);

      await t.prisma.passwordToken.update({
        where: { userId },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await setPassword(second).expect(422);
    });

    it('stop working when the user is disabled', async () => {
      const { userId } = await t.as('billing');
      const token = await reset(userId);
      await admin.post(`/api/users/${userId}/disable`).expect(200);
      await setPassword(token).expect(422);
      const user = await t.prisma.user.findUniqueOrThrow({ where: { id: userId } });
      expect(user.passwordHash).toBeNull();
    });

    it('stop working when the admin who made them loses the right to', async () => {
      const removals: ((id: string) => Test)[] = [
        (id) => admin.post(`/api/users/${id}/disable`),
        (id) => admin.post(`/api/users/${id}/reset-password`),
        (id) => admin.put(`/api/users/${id}/role`, { role: 'dispatcher' }),
      ];
      for (const remove of removals) {
        const leaver = await t.as('admin');
        const colleague = await t.as('billing');
        const email = `spare-${randomUUID()}@test.example`;
        const invited = await leaver
          .post('/api/users', { email, name: 'Spare', role: 'admin' })
          .expect(201);
        const again = await leaver
          .post(`/api/users/${colleague.userId}/reset-password`)
          .expect(200);

        await remove(leaver.userId).expect(200);
        await setPassword(tokenIn(invited.body)).expect(422);
        await setPassword(tokenIn(again.body)).expect(422);

        // Whoever was invited for a good reason gets a new link from somebody else.
        await setPassword(await reset(invited.body.user.id)).expect(204);
      }
    });

    it('are not made by an admin who is being disabled at that moment', async () => {
      const leaver = await t.as('admin');
      const email = `spare-${randomUUID()}@test.example`;
      let invitation: Promise<Response> | undefined;
      await t.prisma.$transaction(async (tx) => {
        await tx.user.update({ where: { id: leaver.userId }, data: { disabledAt: new Date() } });
        // Passes the session check, because the change is not committed yet.
        invitation = leaver
          .post('/api/users', { email, name: 'Spare', role: 'admin' })
          .then((res) => res);
        await new Promise((resolve) => setTimeout(resolve, 1000));
      });
      expect((await invitation)?.status).toBe(403);
      expect(await t.prisma.user.count({ where: { email } })).toBe(0);
    });

    it('do not accept a short password', async () => {
      const { userId } = await t.as('billing');
      const token = await reset(userId);
      await setPassword(token, 'too short').expect(422);
      await setPassword(token).expect(204);
    });
  });

  describe('changing your own', () => {
    it('signs out the other devices and keeps this one', async () => {
      const user = await t.as('driver');
      const cookie = String((await signIn(user.email, TEST_PASSWORD)).headers['set-cookie']);
      const otherDevice = () => t.anonymous().get('/api/auth/me').set('Cookie', cookie);
      await otherDevice().expect(200);

      await user
        .post('/api/auth/change-password', {
          currentPassword: TEST_PASSWORD,
          newPassword: NEW_PASSWORD,
        })
        .expect(204);

      await otherDevice().expect(401);
      await user.get('/api/auth/me').expect(200);
      expect(await t.prisma.session.count({ where: { userId: user.userId } })).toBe(1);
      await signIn(user.email, TEST_PASSWORD).expect(401);
      await signIn(user.email, NEW_PASSWORD).expect(200);
    });

    it('needs the current password', async () => {
      const user = await t.as('driver');
      const res = await user
        .post('/api/auth/change-password', { currentPassword: 'wrong', newPassword: NEW_PASSWORD })
        .expect(422);
      expect(res.body.error.details[0].path).toBe('currentPassword');
      await user.get('/api/auth/me').expect(200);
      await signIn(user.email, TEST_PASSWORD).expect(200);
    });
  });

  describe('guessing', () => {
    it('stops after 10 tries, even in parallel, and only for that address', async () => {
      const { email } = await t.as('dispatcher');
      const guesses = await Promise.all(
        Array.from({ length: 12 }, () => signIn(email, 'guess', '203.0.113.7')),
      );
      const refused = guesses.filter((res) => res.status === 429);
      expect(refused).toHaveLength(2);
      expect(guesses.filter((res) => res.status === 401)).toHaveLength(10);

      const blocked = await signIn(email, TEST_PASSWORD, '203.0.113.7').expect(429);
      expect(blocked.body.error.code).toBe('rate_limited');
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
      expect(Number(blocked.headers['retry-after'])).toBeLessThanOrEqual(15 * 60);

      await signIn(email, TEST_PASSWORD, '203.0.113.8').expect(200);
    });

    it('does not believe an address that the caller wrote in the header', async () => {
      const { email } = await t.as('dispatcher');
      // Our proxy adds the last entry. This caller is in a private network, like a proxy.
      const guess = (made: number) => signIn(email, 'guess', `198.51.100.${made}, 10.0.0.5`);
      for (let i = 0; i < 10; i++) await guess(i).expect(401);
      await guess(10).expect(429);
    });

    it('treats unknown emails the same, so that the limit does not tell who exists', async () => {
      const guess = () => signIn('nobody@test.example', 'guess', '203.0.113.9');
      for (let i = 0; i < 10; i++) await guess().expect(401);
      await guess().expect(429);
    });
  });

  it('starts no session for a password that is being reset at that moment', async () => {
    const { userId, email } = await t.as('dispatcher');
    let login: Promise<Response> | undefined;
    await t.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { passwordHash: null } });
      await tx.session.deleteMany({ where: { userId } });
      // Reads the old password, because the reset is not committed yet.
      login = signIn(email, TEST_PASSWORD).then((res) => res);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    });
    expect((await login)?.status).toBe(401);
    expect(await t.prisma.session.count({ where: { userId } })).toBe(0);
  });
});
