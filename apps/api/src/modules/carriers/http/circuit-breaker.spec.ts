import { CircuitBreaker } from './circuit-breaker';

describe('CircuitBreaker', () => {
  let now: number;
  let opened: number;
  let breaker: CircuitBreaker;

  beforeEach(() => {
    now = 0;
    opened = 0;
    const settings = { failures: 3, openMs: 1_000 };
    breaker = new CircuitBreaker(
      settings,
      () => now,
      () => (opened += 1),
    );
  });

  const isOutage = (error: unknown) => (error as Error).message === 'down';
  const succeed = () => breaker.run(async () => 'ok', isOutage);
  const fail = (message = 'down') =>
    breaker.run(() => Promise.reject(new Error(message)), isOutage).catch(() => undefined);
  /** A call that ends when the test says so. */
  const slowCall = () => {
    let end: (error?: Error) => void = () => undefined;
    const call = new Promise<void>((resolve, reject) => {
      end = (error) => (error ? reject(error) : resolve());
    });
    const done = breaker.run(() => call, isOutage).catch(() => undefined);
    return async (error?: Error) => {
      end(error);
      await done;
    };
  };

  it('opens after failures in a row', async () => {
    await fail();
    await fail();
    await succeed();
    await fail();
    await fail();
    expect(breaker.state).toBe('closed');
    await fail();
    expect(breaker.state).toBe('open');
    expect(breaker.waitMs()).toBe(1_000);
    expect(opened).toBe(1);
  });

  it('does not count a refusal as an outage', async () => {
    await fail();
    await fail();
    await fail('refused');
    await fail();
    expect(breaker.state).toBe('closed');
  });

  it('lets one call try after the pause', async () => {
    for (let i = 0; i < 3; i++) await fail();
    now = 1_000;
    expect(breaker.state).toBe('half_open');
    expect(breaker.waitMs()).toBe(0);
    const endTrial = slowCall();
    expect(breaker.waitMs()).toBeGreaterThan(0);
    await endTrial();
    expect(breaker.state).toBe('closed');
    expect(breaker.waitMs()).toBe(0);
  });

  it('opens again when the trial fails', async () => {
    for (let i = 0; i < 3; i++) await fail();
    now = 1_500;
    await fail();
    expect(breaker.state).toBe('open');
    expect(breaker.waitMs()).toBe(1_000);
  });

  it('ignores the end of calls from before it opened', async () => {
    const endFirst = slowCall();
    const endSecond = slowCall();
    for (let i = 0; i < 3; i++) await fail();
    now = 600;
    await endFirst();
    await endSecond(new Error('down'));
    expect(breaker.state).toBe('open');
    expect(breaker.waitMs()).toBe(400);
  });
});
