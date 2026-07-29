import type { AvailableStock, StockLine } from './stock.service';

export interface PickPlan {
  /** What to reserve and to pick, one line per item and bin. */
  picks: StockLine[];
  /** Items that the warehouse does not have enough of. */
  short: { skuId: string; requested: number; available: number }[];
}

/**
 * Chooses the bins for an order, with as few stops as possible: one bin that has the
 * whole quantity, and of several the one with the fewest units, so that small rests are
 * used up. When no bin has enough, it starts with the fullest.
 */
export function planPicks(
  lines: { skuId: string; quantity: number }[],
  stock: AvailableStock[],
): PickPlan {
  const plan: PickPlan = { picks: [], short: [] };
  for (const { skuId, quantity } of lines) {
    const bins = stock
      .filter((bin) => bin.skuId === skuId)
      .sort((a, b) => a.available - b.available || a.binCode.localeCompare(b.binCode));
    const available = bins.reduce((sum, bin) => sum + bin.available, 0);
    if (available < quantity) {
      plan.short.push({ skuId, requested: quantity, available });
      continue;
    }

    const enough = bins.find((bin) => bin.available >= quantity);
    let missing = quantity;
    for (const bin of enough ? [enough] : bins.reverse()) {
      if (missing === 0) break;
      const taken = Math.min(missing, bin.available);
      plan.picks.push({ skuId, binId: bin.binId, quantity: taken });
      missing -= taken;
    }
  }
  return plan;
}
