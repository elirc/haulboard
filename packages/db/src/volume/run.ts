import { parseArgs } from 'node:util';
import { PLACES } from './places';

/** What one run makes. The same values give the same data. */
export interface VolumeRun {
  seed: number;
  /** A day, such as `2026-09-07`. Everything happened in the 365 days before it, in UTC. */
  until: string;
  customers: number;
  warehouses: number;
  drivers: number;
  shipments: number;
  /** Of the password that all development accounts have. */
  passwordHash: string;
  cancellationFeeCents: number;
}

export type VolumeOptions = Omit<VolumeRun, 'passwordHash' | 'cancellationFeeCents'>;

/** `--scale 0.01 --seed 7 --until 2026-09-07`. Each of them can be left out. */
export function readOptions(args: string[], today = new Date()): VolumeOptions {
  const { values } = parseArgs({
    args,
    options: {
      scale: { type: 'string', default: '1' },
      seed: { type: 'string', default: '1' },
      until: { type: 'string', default: today.toISOString().slice(0, 10) },
    },
  });
  const { until } = values;
  const scale = Number(values.scale);
  const seed = Number(values.seed);
  if (!(scale >= 0.001 && scale <= 4)) throw new Error('--scale has to be from 0.001 to 4');
  if (!Number.isInteger(seed) || seed < 0 || seed > 1e9) {
    throw new Error('--seed has to be a whole number up to 1000000000');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(until) || Number.isNaN(Date.parse(until))) {
    throw new Error('--until has to be a day, such as 2026-09-07');
  }

  // With a hundredth of the customers, there would be two. So these shrink more slowly.
  const slowly = Math.sqrt(scale);
  return {
    seed,
    until,
    customers: Math.max(5, Math.round(200 * slowly)),
    warehouses: Math.min(PLACES.length, Math.max(2, Math.round(40 * slowly))),
    drivers: Math.max(100, Math.round(2_000 * slowly)),
    shipments: Math.round(500_000 * scale),
  };
}
