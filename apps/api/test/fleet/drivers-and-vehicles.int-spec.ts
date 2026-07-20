import type { DriverView } from '@haulboard/contracts';
import { createTestApp, type TestApp, type TestClient } from '../support/app';
import { uniqueCode } from '../warehouses/fixtures';

describe('drivers and vehicles', () => {
  let t: TestApp;
  let admin: TestClient;
  let dispatcher: TestClient;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await t.as('admin');
    dispatcher = await t.as('dispatcher');
  });
  afterAll(() => t.close());

  it('lets a dispatcher add a vehicle once', async () => {
    const code = uniqueCode('van');
    const input = { code: code.toLowerCase(), licensePlate: code.slice(-8) };
    const { body } = await dispatcher.post('/api/vehicles', input).expect(201);
    expect(body).toMatchObject({ code, licensePlate: code.slice(-8) });
    const again = await dispatcher.post('/api/vehicles', input).expect(409);
    expect(again.body.error.code).toBe('vehicle_exists');

    const list = await dispatcher.get('/api/vehicles').expect(200);
    expect(list.body.items).toContainEqual(body);
  });

  it('makes a driver of a user with that role, once', async () => {
    const { userId } = await t.as('driver');
    const input = { userId, phone: '+1 312 555 0101' };
    await dispatcher.post('/api/drivers', input).expect(403);
    const { body } = await admin.post('/api/drivers', input).expect(201);
    expect(body).toMatchObject({ ...input, name: 'driver', active: true });
    const again = await admin.post('/api/drivers', input).expect(409);
    expect(again.body.error.code).toBe('driver_exists');

    for (const wrong of [admin.userId, (await t.as('warehouse')).userId]) {
      await admin.post('/api/drivers', { ...input, userId: wrong }).expect(422);
    }
  });

  it('shows who can no longer drive', async () => {
    const { userId } = await t.as('driver');
    await admin.post('/api/drivers', { userId, phone: '+1 312 555 0102' }).expect(201);
    await t.prisma.user.update({ where: { id: userId }, data: { disabledAt: new Date() } });
    const { body } = await dispatcher.get('/api/drivers').expect(200);
    const listed = body.items.find((driver: DriverView) => driver.userId === userId);
    expect(listed).toMatchObject({ name: 'driver', active: false });
  });

  it('keeps everybody else out', async () => {
    const customer = await t.createCustomer();
    for (const client of [await t.as('customer', customer.id), await t.as('driver')]) {
      for (const url of ['/api/vehicles', '/api/drivers']) {
        await client.get(url).expect(403);
        await client.post(url, {}).expect(403);
      }
    }
  });
});
