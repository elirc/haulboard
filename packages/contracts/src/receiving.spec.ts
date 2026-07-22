import { countReceiptSchema, createReceiptSchema, listPutawayQuerySchema } from './receiving';

const skuId = '0b0f3a7e-6a39-4d0b-9c39-0f5a5b8f7e11';
const otherSkuId = '5f6c3c1e-3c53-4a53-9d0c-0b2f0f0a7d10';
const receipt = (lines: object[], more: object = {}) => ({ warehouseId: skuId, lines, ...more });

describe('createReceiptSchema', () => {
  it('takes one line per item', () => {
    const lines = [
      { skuId, expectedQuantity: 5 },
      { skuId: otherSkuId, expectedQuantity: 1 },
    ];
    expect(createReceiptSchema.parse(receipt(lines)).lines).toEqual(lines);

    const twice = [
      { skuId, expectedQuantity: 5 },
      { skuId: skuId.toUpperCase(), expectedQuantity: 1 },
    ];
    expect(createReceiptSchema.safeParse(receipt(twice)).success).toBe(false);
    expect(createReceiptSchema.safeParse(receipt([])).success).toBe(false);
  });

  it.each([0, -1, 1.5, 1_000_001])('refuses to expect %s units', (expectedQuantity) => {
    expect(createReceiptSchema.safeParse(receipt([{ skuId, expectedQuantity }])).success).toBe(
      false,
    );
  });

  it('takes a day and not a time', () => {
    const on = (expectedOn: string) =>
      createReceiptSchema.safeParse(receipt([{ skuId, expectedQuantity: 1 }], { expectedOn }))
        .success;
    expect(on('2026-07-20')).toBe(true);
    expect(on('2026-07-32')).toBe(false);
    expect(on('2026-07-20T10:00:00Z')).toBe(false);
  });
});

describe('countReceiptSchema', () => {
  const accepts = (line: object) => countReceiptSchema.safeParse({ lines: [line] }).success;

  it('takes zero, for what did not come', () => {
    expect(accepts({ skuId, countedQuantity: 0, previousCount: null })).toBe(true);
    expect(accepts({ skuId, countedQuantity: -1, previousCount: null })).toBe(false);
  });

  it('wants to know which count the person saw', () => {
    expect(accepts({ skuId, countedQuantity: 5, previousCount: 3 })).toBe(true);
    expect(accepts({ skuId, countedQuantity: 5 })).toBe(false);
  });
});

describe('listPutawayQuerySchema', () => {
  it('has the page size of every other list', () => {
    expect(listPutawayQuerySchema.parse({})).toEqual({ limit: 25 });
    expect(listPutawayQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
  });
});
