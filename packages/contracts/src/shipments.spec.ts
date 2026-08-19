import {
  canCancel,
  createShipmentSchema,
  expectedDate,
  listShipmentsQuerySchema,
  replaceLegsSchema,
} from './shipments';

const address = {
  name: 'Fernwood Kitchenware',
  line1: '12 Mill Road',
  city: 'Chicago',
  region: 'IL',
  postalCode: '60607',
};
const parcel = { weightGrams: 1200, lengthMm: 300, widthMm: 200, heightMm: 100 };

describe('canCancel', () => {
  it('lets customers cancel until pickup', () => {
    expect(canCancel('created', 'customer')).toBe(true);
    expect(canCancel('booked', 'customer')).toBe(true);
    expect(canCancel('picked_up', 'customer')).toBe(false);
    expect(canCancel('exception', 'customer')).toBe(false);
  });

  it('lets dispatchers cancel an exception too, but nothing that moves or is final', () => {
    expect(canCancel('exception', 'dispatcher')).toBe(true);
    expect(canCancel('in_transit', 'dispatcher')).toBe(false);
    expect(canCancel('delivered', 'admin')).toBe(false);
  });

  it('is not for other roles', () => {
    expect(canCancel('created', 'billing')).toBe(false);
    expect(canCancel('created', 'driver')).toBe(false);
  });
});

describe('expectedDate', () => {
  const dates = { estimatedAt: '2026-08-12T12:00:00.000Z', promisedAt: '2026-08-14T12:00:00.000Z' };

  it('is the estimate, then the promise, and only while they are ahead', () => {
    const on = (day: string) => expectedDate(dates, new Date(`${day}T00:00:00Z`));
    expect(on('2026-08-11')).toBe(dates.estimatedAt);
    expect(on('2026-08-13')).toBe(dates.promisedAt);
    expect(on('2026-08-15')).toBeNull();
  });

  it('does without the date that is missing', () => {
    const now = new Date('2026-08-11T00:00:00Z');
    expect(expectedDate({ ...dates, estimatedAt: null }, now)).toBe(dates.promisedAt);
    expect(expectedDate({ estimatedAt: null, promisedAt: null }, now)).toBeNull();
  });
});

describe('shipment schemas', () => {
  it('fills in the defaults', () => {
    const input = createShipmentSchema.parse({
      origin: address,
      destination: address,
      parcels: [parcel],
    });
    expect(input.serviceLevel).toBe('standard');
    expect(input.origin.country).toBe('US');
  });

  it('needs a parcel', () => {
    const result = createShipmentSchema.safeParse({
      origin: address,
      destination: address,
      parcels: [],
    });
    expect(result.success).toBe(false);
  });

  it('treats an empty search box as no filter', () => {
    expect(listShipmentsQuerySchema.parse({ q: '  ' })).toEqual({ limit: 25 });
  });

  it('refuses a range that ends before it starts', () => {
    const result = listShipmentsQuerySchema.safeParse({
      createdFrom: '2026-07-02T00:00:00Z',
      createdTo: '2026-07-01T00:00:00Z',
    });
    expect(result.success).toBe(false);
  });

  it('wants a hand-over after every leg but the last', () => {
    const problems = (...handOvers: (object | undefined)[]) => {
      const legs = handOvers.map((handOver) => ({ carrierId: 'own_fleet', handOver }));
      return replaceLegsSchema.safeParse({ legs }).error?.issues.map(({ path }) => path.join('.'));
    };
    expect(problems(undefined)).toBeUndefined();
    expect(problems(address, undefined)).toBeUndefined();
    expect(problems(undefined, undefined)).toEqual(['legs.0.handOver']);
    expect(problems(address, address)).toEqual(['legs.1.handOver']);
    expect(problems()).toEqual(['legs']);
  });
});
