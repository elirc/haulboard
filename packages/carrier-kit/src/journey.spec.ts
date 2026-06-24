import { ParcelStore, type ParcelEvent } from './parcels';
import { toyJourney } from './test-support/toy-carrier';

describe('moving a parcel', () => {
  let now: Date;
  let events: ParcelEvent[];
  let store: ParcelStore<null>;

  beforeEach(() => {
    now = new Date('2026-07-14T10:00:00.400Z');
    events = [];
    store = new ParcelStore(
      toyJourney,
      () => now,
      (event) => events.push(event),
    );
    store.create({
      trackingNumber: 'T1',
      reference: 'ref-1',
      origin: { city: 'Here', region: 'HE' },
      destination: { city: 'There', region: 'TH' },
      details: null,
    });
  });

  const statuses = () => events.map((event) => event.status);
  const times = () => events.map((event) => event.occurredAt.toISOString().slice(11, 19));

  it('walks through every step up to the target', () => {
    store.advance('T1', 'HOME');
    expect(statuses()).toEqual(['NEW', 'MOVING', 'HOME']);
    expect(events.map((event) => event.sequence)).toEqual([1, 2, 3]);
  });

  it('spreads the steps over the time that has passed', () => {
    now = new Date('2026-07-14T10:10:00Z');
    store.advance('T1', 'HOME');
    expect(times()).toEqual(['10:00:00', '10:05:00', '10:10:00']);
  });

  it('never gives two events of a parcel the same time', () => {
    store.advance('T1', 'HOME');
    expect(times()).toEqual(['10:00:00', '10:00:01', '10:00:02']);
  });

  it('goes back to the depot after a problem', () => {
    store.advance('T1', 'STUCK');
    store.advance('T1', 'STUCK');
    store.advance('T1', 'HOME');
    expect(statuses()).toEqual(['NEW', 'MOVING', 'STUCK', 'MOVING', 'STUCK', 'MOVING', 'HOME']);
  });

  it.each([
    ['backwards', ['HOME'], 'MOVING'],
    ['past a final problem', ['GONE'], 'HOME'],
    ['from delivered to a problem', ['HOME'], 'STUCK'],
  ])('does not move a parcel %s', (_case, before, to) => {
    for (const status of before) store.advance('T1', status);
    const known = events.length;
    expect(() => store.advance('T1', to)).toThrow(/cannot go from/);
    expect(events).toHaveLength(known);
  });

  it('refuses unknown statuses and names the known ones', () => {
    expect(() => store.advance('T1', 'LOST')).toThrow(/NEW, MOVING, HOME, STUCK, GONE/);
  });

  it('cancels a parcel only before it moves', () => {
    const parcel = store.find('T1')!;
    store.advance('T1', 'MOVING');
    expect(store.cancel(parcel)).toBe(false);
    expect(parcel.cancelled).toBe(false);
  });

  it('does not move a cancelled parcel', () => {
    expect(store.cancel(store.find('T1')!)).toBe(true);
    expect(() => store.advance('T1', 'MOVING')).toThrow('T1 is cancelled');
  });
});
