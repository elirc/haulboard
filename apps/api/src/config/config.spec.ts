import { loadConfig } from './config';

describe('loadConfig', () => {
  const before = { ...process.env };
  afterEach(() => {
    process.env = { ...before };
  });

  it('refuses to start in production when webhooks could reach our own network', () => {
    process.env.NODE_ENV = 'production';
    process.env.WEBHOOK_TARGETS = 'any';
    expect(() => loadConfig()).toThrow('WEBHOOK_TARGETS');

    delete process.env.WEBHOOK_TARGETS;
    expect(loadConfig().WEBHOOK_TARGETS).toBe('public');
  });
});
