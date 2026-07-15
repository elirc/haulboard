import { randomUUID } from 'node:crypto';
import type { StopKind } from './events';
import { MAX_ROUTE_STOPS, setRouteStopsSchema } from './fleet';

const [one, two] = [randomUUID(), randomUUID()];

const problems = (stops: [legId: string, kind: StopKind][]) => {
  const result = setRouteStopsSchema.safeParse({
    version: 1,
    stops: stops.map(([legId, kind]) => ({ legId, kind })),
  });
  return result.error?.issues.map(({ path, message }) => [path.join('.'), message]) ?? [];
};

describe('setRouteStopsSchema', () => {
  it('accepts pickups on the way, goods loaded at the warehouse, and an empty route', () => {
    expect(problems([])).toEqual([]);
    expect(
      problems([
        [one, 'pickup'],
        [two, 'delivery'],
        [one, 'delivery'],
      ]),
    ).toEqual([]);
  });

  it('refuses a pickup without a delivery on the same route', () => {
    expect(problems([[one, 'pickup']])).toEqual([
      ['stops.0', 'Add the delivery of these goods to the same route'],
    ]);
  });

  it('refuses a delivery before its pickup', () => {
    expect(
      problems([
        [one, 'delivery'],
        [one, 'pickup'],
      ]),
    ).toEqual([['stops.1', 'Goods have to be picked up before they are delivered']]);
  });

  it('refuses the same stop twice, also with an id in capitals', () => {
    expect(
      problems([
        [one, 'delivery'],
        [two, 'delivery'],
        [one.toUpperCase(), 'delivery'],
      ]),
    ).toEqual([['stops.2', 'The same delivery is already stop 1']]);
  });

  it('has room for a long day, and not more', () => {
    const stops = (count: number) =>
      Array.from({ length: count }, (): [string, StopKind] => [randomUUID(), 'delivery']);
    expect(problems(stops(MAX_ROUTE_STOPS))).toEqual([]);
    expect(problems(stops(MAX_ROUTE_STOPS + 1))).toHaveLength(1);
  });
});
