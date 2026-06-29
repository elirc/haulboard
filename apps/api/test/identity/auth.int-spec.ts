import { createTestApp, TEST_PASSWORD, type TestApp } from '../support/app';

describe('sign in', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  it('signs in, knows who is calling, and signs out', async () => {
    const customer = await t.createCustomer();
    const client = await t.as('customer', customer.id);

    const me = await client.get('/api/auth/me').expect(200);
    expect(me.body.user).toMatchObject({ role: 'customer', customerId: customer.id });

    await client.post('/api/auth/logout').expect(204);
    await client.get('/api/auth/me').expect(401);
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const admin = await t.as('admin');
    const { email } = await t.prisma.user.findUniqueOrThrow({ where: { id: admin.userId } });
    const login = (body: object) => t.anonymous().post('/api/auth/login').send(body).expect(401);

    const wrongPassword = await login({ email, password: 'nope' });
    const unknownEmail = await login({ email: 'nobody@test.example', password: 'nope' });
    expect(wrongPassword.body.error.message).toBe(unknownEmail.body.error.message);
  });

  it('never stores the session token', async () => {
    const admin = await t.as('admin');
    const { email } = await t.prisma.user.findUniqueOrThrow({ where: { id: admin.userId } });
    const res = await t
      .anonymous()
      .post('/api/auth/login')
      .send({ email, password: TEST_PASSWORD })
      .expect(200);
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');

    const token = /hb_session=([^;]+)/.exec(cookie)?.[1];
    expect(token).toBeTruthy();
    expect(await t.prisma.session.findUnique({ where: { tokenHash: token! } })).toBeNull();
  });

  it('ends the session of a disabled user at once', async () => {
    const dispatcher = await t.as('dispatcher');
    await dispatcher.get('/api/auth/me').expect(200);
    await t.prisma.user.update({
      where: { id: dispatcher.userId },
      data: { disabledAt: new Date() },
    });
    await dispatcher.get('/api/auth/me').expect(401);
  });

  it('signs a driver out after 30 idle minutes, but not a dispatcher', async () => {
    const longAgo = new Date(Date.now() - 31 * 60 * 1000);
    const driver = await t.as('driver');
    const dispatcher = await t.as('dispatcher');
    for (const { userId } of [driver, dispatcher]) {
      await t.prisma.session.updateMany({ where: { userId }, data: { lastSeenAt: longAgo } });
    }
    await driver.get('/api/auth/me').expect(401);
    await dispatcher.get('/api/auth/me').expect(200);
  });

  it('refuses writes from another origin', async () => {
    const admin = await t.as('admin');
    await admin.post('/api/auth/logout').set('Origin', 'https://evil.example').expect(403);
    await admin.get('/api/auth/me').expect(200);
    await admin.post('/api/auth/logout').set('Origin', 'http://localhost:5400').expect(204);
  });

  it('keeps routes private and checks the role', async () => {
    await t.anonymous().get('/internal/queues').expect(401);
    const billing = await t.as('billing');
    await billing.get('/internal/queues').expect(403);
    const admin = await t.as('admin');
    await admin.get('/internal/queues').expect(200);
  });

  it('answers bad input with the fields that are wrong', async () => {
    const res = await t.anonymous().post('/api/auth/login').send({ email: 'x' }).expect(422);
    const paths = res.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(expect.arrayContaining(['email', 'password']));
    expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
  });
});
