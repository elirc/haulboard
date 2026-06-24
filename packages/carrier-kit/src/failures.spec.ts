import { failureSettingsFromEnv, NO_FAILURES } from './failures';

describe('failure settings from the environment', () => {
  it('are off when nothing is set', () => {
    expect(failureSettingsFromEnv({})).toEqual(NO_FAILURES);
  });

  it('read every variable', () => {
    const env = {
      FAIL_LATENCY_MS: '250',
      FAIL_TIMEOUT_RATE: '0.1',
      FAIL_ERROR_RATE: '0.2',
      FAIL_RATE_LIMIT: '60',
      FAIL_DUPLICATE_EVENTS: '0.3',
      FAIL_OUT_OF_ORDER: '0.4',
      FAIL_SEED: '7',
    };
    expect(failureSettingsFromEnv(env)).toEqual({
      latencyMs: 250,
      timeoutRate: 0.1,
      errorRate: 0.2,
      rateLimitPerMinute: 60,
      duplicateEventRate: 0.3,
      outOfOrderRate: 0.4,
      seed: 7,
    });
  });

  it.each([
    ['a rate above 1', { FAIL_ERROR_RATE: '20' }],
    ['a word', { FAIL_LATENCY_MS: 'slow' }],
  ])('refuse %s, so that a typo stops the service', (_case, env) => {
    expect(() => failureSettingsFromEnv(env)).toThrow();
  });
});
