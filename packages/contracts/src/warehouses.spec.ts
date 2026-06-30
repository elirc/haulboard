import { adjustStockSchema, createBinSchema, createWarehouseSchema } from './warehouses';

const warehouse = {
  code: 'chi1',
  name: 'Chicago North',
  timeZone: 'America/Chicago',
  address: {
    name: 'Haulboard Chicago',
    line1: '1 Dock Road',
    city: 'Chicago',
    region: 'IL',
    postalCode: '60601',
  },
};

describe('createWarehouseSchema', () => {
  it('stores codes in upper case', () => {
    expect(createWarehouseSchema.parse(warehouse).code).toBe('CHI1');
    expect(createBinSchema.parse({ code: ' a-01-3 ', zone: 'a', kind: 'storage' })).toEqual({
      code: 'A-01-3',
      zone: 'A',
      kind: 'storage',
    });
  });

  it.each(['America/Chicago', 'Europe/London', 'UTC'])('accepts the time zone %s', (timeZone) => {
    expect(createWarehouseSchema.safeParse({ ...warehouse, timeZone }).success).toBe(true);
  });

  it.each(['', '-06:00', 'Chicago', 'America/Nowhere'])(
    'refuses the time zone "%s"',
    (timeZone) => {
      expect(createWarehouseSchema.safeParse({ ...warehouse, timeZone }).success).toBe(false);
    },
  );
});

describe('adjustStockSchema', () => {
  const adjustment = {
    skuId: '5f6c3c1e-3c53-4a53-9d0c-0b2f0f0a7d10',
    binId: '0b0f3a7e-6a39-4d0b-9c39-0f5a5b8f7e11',
    expectedOnHand: 50,
    countedOnHand: 47,
    reason: 'Three were damaged',
  };

  it('needs a reason and a difference', () => {
    expect(adjustStockSchema.safeParse(adjustment).success).toBe(true);
    expect(adjustStockSchema.safeParse({ ...adjustment, reason: '  ' }).success).toBe(false);
    expect(adjustStockSchema.safeParse({ ...adjustment, countedOnHand: 50 }).success).toBe(false);
  });

  it('refuses counts below zero and parts of a unit', () => {
    expect(adjustStockSchema.safeParse({ ...adjustment, countedOnHand: -1 }).success).toBe(false);
    expect(adjustStockSchema.safeParse({ ...adjustment, countedOnHand: 1.5 }).success).toBe(false);
  });
});
