import { startTidewater } from '@haulboard/carrier-tidewater';
import type { ShipmentStatus } from '@haulboard/contracts';
import type { CarrierAdapter } from '../../src/modules/carriers/carrier-adapter';
import {
  CarrierRateLimited,
  CarrierUnavailable,
  LOGIN_RETRY_MS,
} from '../../src/modules/carriers/carrier-errors';
import { CarriersService } from '../../src/modules/carriers/carriers.service';
import { ShipmentStatusService } from '../../src/modules/shipments/shipment-status.service';
import { TidewaterEventsService } from '../../src/modules/tracking/polling/tidewater-events.service';
import { systemContext } from '../../src/platform/auth/auth-context';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { createTestApp, type TestApp } from '../support/app';
import { bookedShipment } from '../support/shipments';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

describe('polling Tidewater', () => {
  let t: TestApp;
  let mock: Awaited<ReturnType<typeof startTidewater>>;
  let adapter: CarrierAdapter;
  let customerId: string;
  /** Tidewater's clock. */
  let now = () => new Date();

  beforeAll(async () => {
    mock = await startTidewater({ holdMs: 0, now: () => now() });
    // Read when the application starts, so the mock has to run first.
    process.env.TIDEWATER_URL = mock.url;
    t = await createTestApp({ consumers: ['shipments'] });
    adapter = t.app.get(CarriersService).adapterFor('tidewater')!;
    ({ id: customerId } = await t.createCustomer());
  });
  beforeEach(async () => {
    now = () => new Date();
    mock.control.reset();
    // Otherwise we would ask about the legs of earlier tests as well.
    await t.prisma.shipmentLeg.updateMany({
      where: { carrierId: 'tidewater' },
      data: { trackingNumber: null },
    });
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    delete process.env.TIDEWATER_URL;
    await t.close();
    await mock.close();
  });

  const poll = async (options?: { allowFailures: boolean }) => {
    await t.jobs.tick('carrier-polling');
    await t.settle(options);
  };
  const saveNumber = (legId: string, trackingNumber: string) =>
    t.prisma.shipmentLeg.update({ where: { id: legId }, data: { trackingNumber } });
  /** A shipment that Tidewater has booked. We may not have saved its number yet. */
  const booked = async ({ isSaved = true } = {}) => {
    const { id, legIds } = await bookedShipment(t, customerId, ['tidewater']);
    const legId = legIds[0]!;
    const { trackingNumber } = await adapter.createLabel({
      from: { postalCode: '60607', country: 'US' },
      to: { postalCode: '80202', country: 'US' },
      parcels: [{ weightGrams: 240_500, lengthMm: 1200, widthMm: 800, heightMm: 1000 }],
      service: 'LTL-STD',
      reference: legId,
    });
    if (isSaved) await saveNumber(legId, trackingNumber);
    return { id, legId, trackingNumber };
  };
  const load = (id: string) =>
    t.prisma.shipment.findUniqueOrThrow({
      where: { id },
      include: {
        history: { orderBy: { id: 'asc' } },
        trackingEvents: { orderBy: { id: 'asc' } },
      },
    });

  it('follows a shipment from the pickup to the delivery', async () => {
    const { id, legId, trackingNumber } = await booked();
    const happened: Date[] = [];
    for (const code of ['AF', 'X1', 'X4', 'X1', 'OD', 'D1']) {
      const events = mock.control.advance(trackingNumber, code);
      happened.push(...events.map(({ occurredAt }) => occurredAt));
      await poll();
    }

    const shipment = await load(id);
    expect(shipment.status).toBe('delivered');
    expect(shipment.deliveredAt).not.toBeNull();
    expect(shipment.history.map(({ toStatus }) => toStatus)).toEqual([
      'booked',
      'picked_up',
      'in_transit',
      'out_for_delivery',
      'delivered',
    ]);
    expect(shipment.history.at(-1)).toMatchObject({ source: 'carrier:tidewater', reason: null });

    const { trackingEvents } = shipment;
    const booking = trackingEvents.find(({ code }) => code === 'BK');
    expect(booking).toMatchObject({ status: null, legId, carrierId: 'tidewater' });
    const scans = trackingEvents.filter((event) => event !== booking);
    expect(scans.map(({ code }) => code)).toEqual(['AF', 'X1', 'X4', 'X1', 'OD', 'D1']);
    // Tidewater gives us the local time in Chicago, without the seconds.
    const toMinute = (time: Date) => Math.floor(time.getTime() / MINUTE_MS) * MINUTE_MS;
    expect(scans.map(({ occurredAt }) => occurredAt.getTime())).toEqual(happened.map(toMinute));

    const deliveries = await t.prisma.outboxEvent.count({
      where: { aggregateId: id, type: 'shipment.delivered' },
    });
    expect(deliveries).toBe(1);
  });

  it('says what went wrong in our own words', async () => {
    const { id, trackingNumber } = await booked();
    mock.control.advance(trackingNumber, 'OD');
    await poll();
    mock.control.advance(trackingNumber, 'CA');
    await poll();
    const { status, history } = await load(id);
    expect(status).toBe('exception');
    expect(history.at(-1)?.reason).toBe('The delivery appointment was missed');
  });

  it('counts an event once, in one answer and in the next', async () => {
    mock.control.setFailures({ duplicateEventRate: 1 });
    const { id, trackingNumber } = await booked();
    mock.control.advance(trackingNumber, 'AF');
    await poll();
    const first = await load(id);
    await poll();
    await poll();

    expect(first.trackingEvents.map(({ code }) => code).sort()).toEqual(['AF', 'BK']);
    expect(first.status).toBe('picked_up');
    expect(await load(id)).toEqual(first);
  });

  it('finds what happened before we knew the tracking number', async () => {
    const known = await booked();
    now = () => new Date(Date.now() - 3 * 60 * MINUTE_MS);
    const late = await booked({ isSaved: false });
    mock.control.advance(late.trackingNumber, 'AF');
    now = () => new Date();
    await poll();
    expect((await load(known.id)).trackingEvents).toHaveLength(1);

    await saveNumber(late.legId, late.trackingNumber);
    await poll();
    const { status, trackingEvents } = await load(late.id);
    expect(status).toBe('picked_up');
    expect(trackingEvents).toHaveLength(2);
  });

  it('leaves a shipment alone that was cancelled while we asked', async () => {
    const { id, trackingNumber } = await booked();
    mock.control.advance(trackingNumber, 'AF');
    const fetchTracking = adapter.fetchTracking.bind(adapter);
    jest.spyOn(adapter, 'fetchTracking').mockImplementationOnce(async (...request) => {
      const events = await fetchTracking(...request);
      await t.app.get(PrismaService).transaction((tx) =>
        t.app.get(ShipmentStatusService).transition(tx, systemContext('test'), {
          shipmentId: id,
          to: 'cancelled',
        }),
      );
      return events;
    });
    await poll();
    const { status, trackingEvents } = await load(id);
    expect(status).toBe('cancelled');
    expect(trackingEvents).toHaveLength(2);
  });

  it('asks only about legs that can still have news', async () => {
    const legs: [ShipmentStatus, days: number, isAsked: boolean][] = [
      ['booked', 10, true],
      ['in_transit', 59, true],
      ['in_transit', 61, false],
      ['exception', 5, true],
      ['delivered', 1, true],
      ['delivered', 3, false],
      ['cancelled', 0, false],
    ];
    const { legIds } = await bookedShipment(
      t,
      customerId,
      legs.map(() => 'tidewater'),
    );
    for (const [index, [status, days]] of legs.entries()) {
      await t.prisma.shipmentLeg.update({
        where: { id: legIds[index]! },
        data: {
          trackingNumber: `TW-${index}`,
          status,
          statusOccurredAt: new Date(Date.now() - days * DAY_MS),
        },
      });
    }
    const ask = jest.spyOn(adapter, 'fetchTracking').mockResolvedValue([]);
    await poll();
    const expected = legs.flatMap(([, , isAsked], index) => (isAsked ? [`TW-${index}`] : []));
    expect(ask.mock.calls.map(([numbers]) => [...numbers].sort())).toEqual([expected]);
  });

  describe('when something fails', () => {
    /** 51 legs, one more than Tidewater answers at a time. */
    const manyLegs = async () => {
      const { legIds } = await bookedShipment(
        t,
        customerId,
        Array.from({ length: 51 }, () => 'tidewater'),
      );
      for (const [index, legId] of legIds.entries()) await saveNumber(legId, `TW-${index}`);
    };
    const callsOf = (ask: jest.SpyInstance) =>
      ask.mock.calls.map(([numbers, since]: [string[], Date | undefined]) => ({
        legs: numbers.length,
        minutes: since ? Math.floor((Date.now() - since.getTime()) / MINUTE_MS) : 'all',
      }));
    const down = (retryAfterMs: number | null = null) =>
      new CarrierUnavailable('tidewater', 'Host unavailable', { retryAfterMs });
    const busy = () =>
      new CarrierRateLimited('tidewater', 'Too many requests', { retryAfterMs: MINUTE_MS });
    /** How long the queue was told to wait, each time that the poller stopped. */
    const pauses = () =>
      t.jobs.completed.flatMap(({ name, options }) => (name === 'resume' ? options.delayMs : []));
    /** The queue in memory does not wait, so the clock has to move on by itself. */
    const letPausesTakeTime = () => {
      let waitedMs = 0;
      const add = t.jobs.add.bind(t.jobs);
      jest.spyOn(t.jobs, 'add').mockImplementation((queue, name, data, options) => {
        if (name === 'resume') waitedMs += options?.delayMs ?? 0;
        return add(queue, name, data, options);
      });
      jest.spyOn(Date, 'now').mockImplementation(() => new Date().getTime() + waitedMs);
    };

    it('goes on with the next legs when it cannot ask about the first ones', async () => {
      await manyLegs();
      const ask = jest
        .spyOn(adapter, 'fetchTracking')
        .mockImplementation(async ([trackingNumber, ...others]) => {
          if (others.length > 0) throw down();
          return [
            {
              key: 'scan-1',
              trackingNumber: trackingNumber!,
              code: 'AF',
              status: 'picked_up',
              description: 'Tidewater picked up the goods',
              city: null,
              region: null,
              occurredAt: new Date(),
            },
          ];
        });
      await poll({ allowFailures: true });
      expect(callsOf(ask)).toEqual([
        { legs: 50, minutes: 'all' },
        { legs: 1, minutes: 'all' },
      ]);
      const trackingNumber = ask.mock.calls[1]![0][0]!;
      const leg = await t.prisma.shipmentLeg.findFirstOrThrow({ where: { trackingNumber } });
      expect(leg.status).toBe('picked_up');
      const message = () => t.jobs.failed.at(-1)?.error?.message;
      expect(message()).toMatch(/^50 not polled, such as TW-\d+: Host unavailable$/);

      // They come first again, and still do not hold up the other one.
      ask.mockClear();
      const failedBefore = t.jobs.failed.length;
      await poll({ allowFailures: true });
      expect(callsOf(ask)).toEqual([
        { legs: 50, minutes: 'all' },
        { legs: 1, minutes: 15 },
      ]);
      expect(t.jobs.failed).toHaveLength(failedBefore + 1);
    });

    it('leaves out the legs that failed when it goes on after a pause', async () => {
      await manyLegs();
      const ask = jest
        .spyOn(adapter, 'fetchTracking')
        .mockResolvedValue([])
        .mockRejectedValueOnce(down())
        .mockRejectedValueOnce(down(30_000));
      await poll({ allowFailures: true });
      expect(callsOf(ask).map(({ legs }) => legs)).toEqual([50, 1, 1]);
      expect(pauses().at(-1)).toBe(MINUTE_MS);
    });

    it('does not repeat a login that was refused for every group', async () => {
      await manyLegs();
      const ask = jest.spyOn(adapter, 'fetchTracking').mockRejectedValue(down(LOGIN_RETRY_MS));
      const failedBefore = t.jobs.failed.length;
      await poll({ allowFailures: true });
      expect(ask).toHaveBeenCalledTimes(1);
      expect(t.jobs.failed).toHaveLength(failedBefore + 1);
    });

    it('begins with the legs that have waited longest', async () => {
      await manyLegs();
      const ask = jest
        .spyOn(adapter, 'fetchTracking')
        .mockResolvedValue([])
        .mockResolvedValueOnce([])
        .mockRejectedValueOnce(down());
      await poll({ allowFailures: true });
      expect(callsOf(ask)).toEqual([
        { legs: 50, minutes: 'all' },
        { legs: 1, minutes: 'all' },
      ]);

      ask.mockClear();
      await poll();
      expect(callsOf(ask)).toEqual([
        { legs: 1, minutes: 'all' },
        { legs: 50, minutes: 15 },
      ]);
    });

    it('comes back after a minute when Tidewater is busy, for the rest of the legs', async () => {
      await manyLegs();
      const ask = jest
        .spyOn(adapter, 'fetchTracking')
        .mockResolvedValue([])
        .mockResolvedValueOnce([])
        .mockRejectedValueOnce(busy());
      await poll();
      expect(callsOf(ask).map(({ legs }) => legs)).toEqual([50, 1, 1]);
      expect(pauses().at(-1)).toBe(MINUTE_MS);
    });

    it('waits longer each time, and then for the next round', async () => {
      const { id, trackingNumber } = await booked();
      mock.control.advance(trackingNumber, 'AF');
      const before = pauses().length;
      const ask = jest.spyOn(adapter, 'fetchTracking').mockRejectedValue(busy());
      letPausesTakeTime();
      await poll();
      // Asked at minute 0, 1 and 3. Minute 7 would be after the start of the next round.
      expect(ask).toHaveBeenCalledTimes(3);
      expect(pauses().slice(before)).toEqual([MINUTE_MS, 2 * MINUTE_MS]);
      expect((await load(id)).status).toBe('booked');

      jest.restoreAllMocks();
      await poll();
      expect((await load(id)).status).toBe('picked_up');
    });

    it('waits only a minute again after a group that worked', async () => {
      await manyLegs();
      const before = pauses().length;
      jest
        .spyOn(adapter, 'fetchTracking')
        .mockResolvedValue([])
        .mockRejectedValueOnce(busy())
        .mockResolvedValueOnce([])
        .mockRejectedValueOnce(busy());
      letPausesTakeTime();
      await poll();
      expect(pauses().slice(before)).toEqual([MINUTE_MS, MINUTE_MS]);
    });

    it('does not let one leg hold up the others', async () => {
      const legs = [await booked(), await booked()];
      for (const { trackingNumber } of legs) mock.control.advance(trackingNumber, 'AF');
      jest
        .spyOn(t.app.get(TidewaterEventsService), 'applyTidewaterEvents')
        .mockRejectedValueOnce(new Error('Not today'));
      await poll({ allowFailures: true });
      expect(t.jobs.failed.at(-1)?.error?.message).toMatch(
        /^1 not polled, such as TW-\d+: Not today$/,
      );
      const statuses = async () =>
        (await Promise.all(legs.map(({ id }) => load(id)))).map(({ status }) => status).sort();
      expect(await statuses()).toEqual(['booked', 'picked_up']);

      await poll();
      expect(await statuses()).toEqual(['picked_up', 'picked_up']);
    });
  });
});
