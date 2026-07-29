import { planPicks } from './pick-plan';

const bin = (binId: string, available: number, skuId = 'mug') => ({
  skuId,
  binId,
  binCode: binId,
  available,
});

describe('planPicks', () => {
  it('takes the bin with the fewest units that still has enough', () => {
    const stock = [bin('A-01', 90), bin('A-02', 6), bin('A-03', 2), bin('A-04', 6)];
    expect(planPicks([{ skuId: 'mug', quantity: 5 }], stock).picks).toEqual([
      { skuId: 'mug', binId: 'A-02', quantity: 5 },
    ]);
  });

  it('starts with the fullest bin when none has enough', () => {
    const stock = [bin('A-01', 3), bin('A-02', 7), bin('A-03', 5)];
    expect(planPicks([{ skuId: 'mug', quantity: 11 }], stock).picks).toEqual([
      { skuId: 'mug', binId: 'A-02', quantity: 7 },
      { skuId: 'mug', binId: 'A-03', quantity: 4 },
    ]);
  });

  it('names every item that is short', () => {
    const stock = [bin('A-01', 3), bin('A-02', 4), bin('B-01', 10, 'pan')];
    const lines = [
      { skuId: 'mug', quantity: 8 },
      { skuId: 'pan', quantity: 10 },
      { skuId: 'kettle', quantity: 1 },
    ];
    expect(planPicks(lines, stock)).toEqual({
      picks: [{ skuId: 'pan', binId: 'B-01', quantity: 10 }],
      short: [
        { skuId: 'mug', requested: 8, available: 7 },
        { skuId: 'kettle', requested: 1, available: 0 },
      ],
    });
  });
});
