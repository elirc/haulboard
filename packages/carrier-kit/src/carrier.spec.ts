import type { CarrierOptions, RunningCarrier } from './carrier';
import { startToy } from './test-support/toy-carrier';

describe('a running carrier', () => {
  let toy: RunningCarrier;

  const start = async (options: CarrierOptions = {}) => {
    toy = await startToy(options);
  };
  const call = (path: string, method = 'GET', body?: unknown) =>
    fetch(`${toy.url}${path}`, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(500),
    });
  const statuses = async (calls: number) => {
    const seen: number[] = [];
    for (let i = 0; i < calls; i++) seen.push((await call('/')).status);
    return seen;
  };

  afterEach(() => toy.close());

  it('answers every call when nothing is switched on', async () => {
    await start();
    expect(await statuses(5)).toEqual([200, 200, 200, 200, 200]);
  });

  it('fails with the server error of the carrier, before doing the work', async () => {
    await start({ failures: { errorRate: 1 } });
    expect((await call('/T1', 'POST')).status).toBe(500);
    expect(toy.control.state().parcels).toEqual([]);
  });

  it('leaves calls without an answer, some with the work done and some not', async () => {
    await start({ failures: { timeoutRate: 1 } });
    const calls = Array.from({ length: 20 }, (_, i) => call(`/T${i}`, 'POST'));
    for (const result of await Promise.allSettled(calls)) {
      expect(result).toMatchObject({ status: 'rejected', reason: { name: 'TimeoutError' } });
    }
    const { counters, parcels } = toy.control.state();
    expect(counters.timeouts).toBe(20);
    expect(parcels.length).toBeGreaterThan(0);
    expect(parcels.length).toBeLessThan(20);
  });

  it('adds latency', async () => {
    await start({ failures: { latencyMs: 120 } });
    const before = performance.now();
    await call('/');
    expect(performance.now() - before).toBeGreaterThan(100);
  });

  it('limits calls per minute and says how long to wait', async () => {
    let now = new Date('2026-07-14T10:00:00Z');
    await start({ now: () => now, failures: { rateLimitPerMinute: 2 } });
    await call('/');
    now = new Date('2026-07-14T10:00:20Z');
    await call('/');

    const refused = await call('/');
    expect(refused.status).toBe(429);
    expect(refused.headers.get('X-Wait-Ms')).toBe('40000');

    now = new Date('2026-07-14T10:01:00Z');
    expect(await statuses(2)).toEqual([200, 429]);
  });

  it('repeats a run with the same seed', async () => {
    await start({ failures: { errorRate: 0.5, seed: 1 } });
    const first = await statuses(30);
    expect(new Set(first)).toEqual(new Set([200, 500]));

    toy.control.setFailures({ seed: 1 });
    expect(await statuses(30)).toEqual(first);
    toy.control.setFailures({ seed: 2 });
    expect(await statuses(30)).not.toEqual(first);
  });

  it('keeps the same calls failing when another setting changes', async () => {
    await start();
    await call('/T1', 'POST');
    toy.control.setFailures({ errorRate: 0.5, seed: 1 });
    const first = await statuses(30);

    toy.control.setFailures({ duplicateEventRate: 0.5, outOfOrderRate: 0.5, seed: 1 });
    const before = await statuses(10);
    toy.control.advance('T1', 'HOME');
    expect([...before, ...(await statuses(20))]).toEqual(first);
  });

  it('never fails on /health and /__control', async () => {
    await start({
      failures: { timeoutRate: 1, errorRate: 1, latencyMs: 60_000, rateLimitPerMinute: 1 },
    });
    for (let i = 0; i < 3; i++) {
      expect((await call('/health')).status).toBe(200);
      expect((await call('/__control/state')).status).toBe(200);
    }
    expect(toy.control.state().counters.calls).toBe(0);
  });

  describe('control API over HTTP', () => {
    it('changes some settings and keeps the others', async () => {
      await start({ failures: { errorRate: 0.1 } });
      const answer = await call('/__control/failures', 'PUT', { latencyMs: 5 });
      expect(await answer.json()).toMatchObject({ latencyMs: 5, errorRate: 0.1 });
      expect(toy.control.state().failures).toMatchObject({ latencyMs: 5, errorRate: 0.1 });
    });

    it.each([
      ['a rate above 1', { errorRate: 2 }],
      ['an unknown setting', { errorrate: 1 }],
      ['a list', []],
    ])('refuses %s', async (_case, change) => {
      await start();
      expect((await call('/__control/failures', 'PUT', change)).status).toBe(422);
      expect(toy.control.state().failures.errorRate).toBe(0);
    });

    it('moves a parcel and returns the events', async () => {
      await start();
      await call('/T1', 'POST');
      const answer = await call('/__control/advance', 'POST', {
        trackingNumber: 'T1',
        to: 'HOME',
      });
      expect(await answer.json()).toMatchObject({
        trackingNumber: 'T1',
        status: 'HOME',
        events: [
          { status: 'MOVING', sequence: 2 },
          { status: 'HOME', sequence: 3 },
        ],
      });
      const { parcels } = toy.control.state();
      expect(parcels).toEqual([
        { trackingNumber: 'T1', reference: 'ref-T1', status: 'HOME', cancelled: false },
      ]);
    });

    it('answers 404 for an unknown parcel and 409 for an impossible move', async () => {
      await start();
      const advance = (trackingNumber: string) =>
        call('/__control/advance', 'POST', { trackingNumber, to: 'NEW' });
      await call('/T1', 'POST');
      expect((await advance('T9')).status).toBe(404);
      expect((await advance('T1')).status).toBe(409);
    });

    it('goes back to the settings of the start on reset', async () => {
      await start({ failures: { errorRate: 0.1 } });
      await call('/T1', 'POST');
      await call('/__control/failures', 'PUT', { errorRate: 1 });
      const answer = await call('/__control/reset', 'POST');
      expect(await answer.json()).toMatchObject({
        failures: { errorRate: 0.1 },
        counters: { calls: 0, events: 0 },
        parcels: [],
      });
    });
  });
});
