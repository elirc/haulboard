import type { ShipmentStatus } from '@haulboard/contracts';
import {
  currentLegIndex,
  decideLeg,
  shipmentStatusFromLegs,
  showsPickup,
  type LegReport,
  type ReportSource,
} from './leg-rules';

const now = new Date('2026-07-14T12:00:00Z');
const at = (time: string) => new Date(`2026-07-14T${time}Z`);
const leg = (status: ShipmentStatus, since = '10:00:00') => ({
  status,
  statusOccurredAt: at(since),
});
const report = (
  status: ShipmentStatus,
  time: string,
  source: ReportSource = 'carrier:pronghorn',
): LegReport => ({ status, occurredAt: at(time), source });

describe('decideLeg', () => {
  it('takes a later event and ignores an earlier one', () => {
    expect(decideLeg(leg('in_transit'), report('out_for_delivery', '10:30:00'), now)).toBe(
      'change',
    );
    expect(decideLeg(leg('in_transit'), report('exception', '09:30:00'), now)).toBe('ignore');
  });

  it('gives the same result for two events of the same time, in either order', () => {
    expect(decideLeg(leg('in_transit'), report('out_for_delivery', '10:00:00'), now)).toBe(
      'change',
    );
    expect(decideLeg(leg('out_for_delivery'), report('in_transit', '10:00:00'), now)).toBe(
      'ignore',
    );
    expect(decideLeg(leg('in_transit'), report('exception', '10:00:00'), now)).toBe('change');
    expect(decideLeg(leg('exception'), report('in_transit', '10:00:00'), now)).toBe('ignore');
  });

  it('moves the time forward when a status is repeated, so that older events stay old', () => {
    expect(decideLeg(leg('in_transit'), report('in_transit', '11:00:00'), now)).toBe('confirm');
    expect(decideLeg(leg('in_transit'), report('in_transit', '09:00:00'), now)).toBe('ignore');
    expect(decideLeg(leg('delivered'), report('delivered', '11:00:00'), now)).toBe('ignore');
  });

  it('lets carriers and drivers skip steps, but not the system', () => {
    expect(decideLeg(leg('booked'), report('out_for_delivery', '11:00:00'), now)).toBe('change');
    expect(decideLeg(leg('booked'), report('picked_up', '11:00:00', 'driver'), now)).toBe('change');
    expect(decideLeg(leg('booked'), report('delivered', '11:00:00', 'system'), now)).toBe('ignore');
  });

  it('takes the first scan even if its rounded time is before the booking', () => {
    expect(decideLeg(leg('booked', '10:00:40'), report('picked_up', '10:00:00'), now)).toBe(
      'change',
    );
  });

  it('lets a delivery clear an exception, even an older delivery', () => {
    expect(decideLeg(leg('exception'), report('delivered', '09:00:00'), now)).toBe('change');
    expect(decideLeg(leg('exception'), report('delivered', '09:00:00', 'driver'), now)).toBe(
      'change',
    );
    expect(decideLeg(leg('exception'), report('in_transit', '09:00:00'), now)).toBe('ignore');
  });

  it('does not let the delivery that a dispatcher reopened come back', () => {
    const reopened = { ...leg('exception', '10:00:00'), reopenedAt: at('10:00:00') };
    expect(decideLeg(reopened, report('delivered', '09:00:00'), now)).toBe('ignore');
    expect(decideLeg(reopened, report('delivered', '10:00:00'), now)).toBe('ignore');
    expect(decideLeg(reopened, report('delivered', '10:30:00'), now)).toBe('change');

    // The second attempt failed too, says a later scan. Then we hear that it succeeded.
    const failedAgain = { ...reopened, statusOccurredAt: at('11:00:00') };
    expect(decideLeg(failedAgain, report('delivered', '10:30:00'), now)).toBe('change');
  });

  it('ignores an event more than 15 minutes in the future', () => {
    expect(decideLeg(leg('in_transit'), report('delivered', '12:15:00'), now)).toBe('change');
    expect(decideLeg(leg('in_transit'), report('delivered', '12:15:01'), now)).toBe('ignore');
  });

  it('never leaves a final status', () => {
    expect(decideLeg(leg('delivered'), report('exception', '11:00:00'), now)).toBe('ignore');
    expect(decideLeg(leg('cancelled'), report('picked_up', '11:00:00'), now)).toBe('ignore');
  });
});

describe('shipmentStatusFromLegs', () => {
  it.each<[ShipmentStatus]>([
    ['booked'],
    ['picked_up'],
    ['in_transit'],
    ['out_for_delivery'],
    ['delivered'],
    ['exception'],
  ])('follows a single leg: %s', (status) => {
    expect(shipmentStatusFromLegs([status])).toBe(status);
  });

  it.each<[ShipmentStatus[], ShipmentStatus, string]>([
    [['booked', 'booked'], 'booked', 'nothing has moved'],
    [['picked_up', 'booked'], 'picked_up', 'the first leg has the goods'],
    [['out_for_delivery', 'booked'], 'in_transit', 'on the way to the hand-over point'],
    [['delivered', 'booked'], 'in_transit', 'waiting between legs'],
    [['delivered', 'picked_up'], 'in_transit', 'the last leg has the goods'],
    [['booked', 'picked_up'], 'in_transit', 'the first leg missed its scans'],
    [['delivered', 'out_for_delivery'], 'out_for_delivery', 'on the final vehicle'],
    [['delivered', 'delivered'], 'delivered', 'handed over'],
    [['in_transit', 'delivered'], 'delivered', 'delivered without the hand-over scan'],
    [['delivered', 'exception'], 'exception', 'the last leg has a problem'],
    [['exception', 'booked'], 'exception', 'the first leg has a problem'],
    [['in_transit', 'exception'], 'exception', 'the label of the next leg failed'],
    [['exception', 'picked_up'], 'in_transit', 'the next leg has the goods'],
    [['exception', 'delivered'], 'delivered', 'the goods arrived anyway'],
    [['cancelled', 'picked_up', 'booked'], 'picked_up', 'a replaced leg does not count'],
  ])('%j is %s: %s', (legs, expected) => {
    expect(shipmentStatusFromLegs(legs)).toBe(expected);
  });

  it('has no answer without legs', () => {
    expect(() => shipmentStatusFromLegs([])).toThrow('without active legs');
  });
});

describe('showsPickup', () => {
  it.each<[ReportSource, ShipmentStatus, boolean]>([
    ['carrier:pronghorn', 'picked_up', true],
    ['carrier:pronghorn', 'out_for_delivery', true],
    ['carrier:pronghorn', 'exception', true],
    ['driver', 'delivered', true],
    ['driver', 'exception', false],
    ['system', 'exception', false],
  ])('%s reports %s: %s', (source, status, expected) => {
    expect(showsPickup({ source, status })).toBe(expected);
  });
});

describe('currentLegIndex', () => {
  it.each<[ShipmentStatus[], number]>([
    [['booked', 'booked'], 0],
    [['delivered', 'booked'], 0],
    [['delivered', 'in_transit'], 1],
    [['delivered', 'delivered'], 1],
    [['cancelled', 'booked'], 1],
    [['cancelled'], -1],
  ])('%j is leg %i', (statuses, index) => {
    expect(currentLegIndex(statuses)).toBe(index);
  });
});
