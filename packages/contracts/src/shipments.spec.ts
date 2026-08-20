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
  // Without a Z, these are times where the test runs. That is what the function goes by.
  const at = (time: string) => new Date(`2026-08-${time}`);
  const dates = {
    estimatedAt: at('12T14:00').toISOString(),
    promisedAt: at('14T12:00').toISOString(),
  };

  it('is the estimate, then the promise, and only while they are ahead', () => {
    expect(expectedDate(dates, at('11T09:00'))).toBe(dates.estimatedAt);
    expect(expectedDate(dates, at('13T09:00'))).toBe(dates.promisedAt);
    expect(expectedDate(dates, at('15T09:00'))).toBeNull();
  });

  it('counts until its day is over, because nobody sees the hour', () => {
    expect(expectedDate(dates, at('12T23:59'))).toBe(dates.estimatedAt);
    expect(expectedDate(dates, at('13T00:00'))).toBe(dates.promisedAt);
    expect(expectedDate(dates, at('14T18:00'))).toBe(dates.promisedAt);
    expect(expectedDate(dates, at('15T00:00'))).toBeNull();
  });

  it('does without the date that is missing', () => {
    const now = at('11T09:00');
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
