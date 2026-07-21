import { startKestrel } from '@haulboard/carrier-kestrel';
import { startPronghorn } from '@haulboard/carrier-pronghorn';
import { startTidewater } from '@haulboard/carrier-tidewater';
import { randomUUID } from 'node:crypto';
import type { CarrierAdapter, CarrierRate } from '../../src/modules/carriers/carrier-adapter';
import { CarrierTimeout } from '../../src/modules/carriers/carrier-errors';
import { CarriersService } from '../../src/modules/carriers/carriers.service';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { createTestApp, type TestApp } from '../support/app';

const request = {
  from: { postalCode: '60607', country: 'US' },
  to: { postalCode: '80202', country: 'US' },
  parcels: [{ weightGrams: 2400, lengthMm: 300, widthMm: 200, heightMm: 150 }],
};
const rate: CarrierRate = {
  service: 'NEXT_DAY',
  serviceLevel: 'express',
  amountCents: 990,
  currency: 'USD',
  transitHours: 24,
};

describe('CarriersService', () => {
  let t: TestApp;
  let mocks: Awaited<ReturnType<typeof startPronghorn>>[];
  const created: string[] = [];

  beforeAll(async () => {
    const [pronghorn, tidewater, kestrel] = await Promise.all([
      startPronghorn(),
      startTidewater(),
      startKestrel(),
    ]);
    mocks = [pronghorn, tidewater, kestrel];
    // Read when the application starts, so the mocks have to run first.
    process.env.PRONGHORN_URL = pronghorn.url;
    process.env.TIDEWATER_URL = tidewater.url;
    process.env.KESTREL_URL = kestrel.url;
    t = await createTestApp();
  });
  afterAll(async () => {
    for (const name of ['PRONGHORN_URL', 'TIDEWATER_URL', 'KESTREL_URL']) delete process.env[name];
    await t.prisma.carrier.deleteMany({ where: { id: { in: created } } });
    await t.close();
    await Promise.all(mocks.map((mock) => mock.close()));
  });

  /** Tests share one database, so each one brings its own carriers. */
  const carrier = async (
    getRates: CarrierAdapter['getRates'],
    active = true,
  ): Promise<CarrierAdapter> => {
    const carrierId = `test_${randomUUID()}`;
    await t.prisma.carrier.create({ data: { id: carrierId, name: 'Test carrier', active } });
    const unused = () => Promise.reject(new Error('Not part of this test'));
    created.push(carrierId);
    return {
      carrierId,
      getRates,
      createLabel: unused,
      fetchLabel: unused,
      voidLabel: unused,
      fetchTracking: unused,
    };
  };
  const service = (...adapters: CarrierAdapter[]) =>
    new CarriersService(t.app.get(PrismaService), adapters);

  it('asks all three carriers in the running application', async () => {
    const carriers = t.app.get(CarriersService);
    const { offers, missing } = await carriers.getRates(request);
    expect(missing).toEqual([]);
    expect(offers.map(({ carrierId, service }) => `${carrierId} ${service}`)).toEqual([
      'kestrel NEXTDAY',
      'pronghorn GROUND',
      'pronghorn EXPRESS',
      'tidewater LTL-STD',
      'tidewater LTL-PRI',
    ]);
    expect(offers).toContainEqual({
      carrierId: 'pronghorn',
      carrierName: expect.any(String),
      service: 'GROUND',
      serviceLevel: 'standard',
      amountCents: 1240,
      currency: 'USD',
      transitHours: 96,
    });
  });

  it('has no adapter for our own fleet', () => {
    const carriers = t.app.get(CarriersService);
    expect(carriers.adapterFor('pronghorn')?.carrierId).toBe('pronghorn');
    expect(carriers.adapterFor('own_fleet')).toBeNull();
  });

  it('returns what arrived and names who failed', async () => {
    const works = await carrier(async () => [rate]);
    const slow = await carrier(async () => {
      throw new CarrierTimeout('slow', 'No answer', { mayHaveWorked: true });
    });
    const broken = await carrier(async () => {
      throw new TypeError('A bug of ours');
    });
    const elsewhere = await carrier(async () => []);

    const { offers, missing } = await service(slow, works, broken, elsewhere).getRates(request);
    expect(offers).toEqual([{ ...rate, carrierId: works.carrierId, carrierName: 'Test carrier' }]);
    expect(missing).toHaveLength(2);
    expect(missing).toEqual(
      expect.arrayContaining([
        { carrierId: slow.carrierId, carrierName: 'Test carrier', reason: 'timeout' },
        { carrierId: broken.carrierId, carrierName: 'Test carrier', reason: 'unavailable' },
      ]),
    );
  });

  it('asks all carriers at the same time', async () => {
    let waiting = 0;
    let everybodyIsHere: () => void = () => undefined;
    const together = new Promise<void>((resolve) => (everybodyIsHere = resolve));
    const meet = async () => {
      waiting += 1;
      if (waiting === 2) everybodyIsHere();
      await together;
      return [rate];
    };
    const { offers } = await service(await carrier(meet), await carrier(meet)).getRates(request);
    expect(offers).toHaveLength(2);
  });

  it('does not ask a carrier that is switched off', async () => {
    const getRates = jest.fn(async () => [rate]);
    const off = await carrier(getRates, false);
    expect(await service(off).getRates(request)).toEqual({ offers: [], missing: [] });
    expect(getRates).not.toHaveBeenCalled();
  });
});
