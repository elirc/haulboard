import { z } from 'zod';
import { CarrierUnavailable } from './carrier-errors';
import { readRates } from './read-rates';

describe('readRates', () => {
  const schema = z.object({ cents: z.number().int() });
  const read = (...items: unknown[]) => readRates('acme', items, schema);

  it('leaves out what it cannot read', () => {
    expect(read({ cents: 1240 }, { cents: 12.4 }, 'hello')).toEqual([{ cents: 1240 }]);
  });

  it('is an outage when nothing is left', () => {
    expect(() => read({ cents: 12.4 }, 'hello')).toThrow(CarrierUnavailable);
  });

  it('believes a carrier that has no rates', () => {
    expect(read()).toEqual([]);
  });
});
