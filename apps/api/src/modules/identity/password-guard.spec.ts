import { Logger } from '@nestjs/common';
import { MemoryRateLimiter } from '../../platform/rate-limit/memory-rate-limiter';
import { PasswordGuard } from './password-guard';

describe('PasswordGuard', () => {
  let guard: PasswordGuard;
  const wrong = async () => null;
  const right = async () => 'session';

  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => {
    guard = new PasswordGuard(new MemoryRateLimiter());
  });

  it('stops one address after 10 wrong passwords for one email', async () => {
    for (let i = 0; i < 10; i++) await guard.run('a@test.example', '203.0.113.1', wrong);

    await expect(guard.run('a@test.example', '203.0.113.1', right)).rejects.toMatchObject({
      status: 429,
    });
    await expect(guard.run('a@test.example', '203.0.113.2', right)).resolves.toBe('session');
    await expect(guard.run('b@test.example', '203.0.113.1', right)).resolves.toBe('session');
  });

  it('stops one address that tries many emails', async () => {
    for (let i = 0; i < 100; i++) await guard.run(`${i}@test.example`, '203.0.113.1', wrong);
    await expect(guard.run('a@test.example', '203.0.113.1', right)).rejects.toThrow('Too many');
  });

  it('counts the addresses of one IPv6 network together', async () => {
    for (let i = 0; i < 10; i++) await guard.run('a@test.example', `2001:db8:1:2::${i}`, wrong);
    await expect(guard.run('a@test.example', '2001:db8:1:2:9::1', right)).rejects.toThrow(
      'Too many',
    );
    await expect(guard.run('a@test.example', '2001:db8:1:3::1', right)).resolves.toBe('session');
  });

  it('stops many addresses that try one email', async () => {
    for (let i = 0; i < 100; i++) await guard.run('a@test.example', `203.0.113.${i}`, wrong);
    await expect(guard.run('a@test.example', '198.51.100.1', right)).rejects.toThrow('Too many');
  });

  it('does not run the check once the limit is reached', async () => {
    for (let i = 0; i < 10; i++) await guard.run('a@test.example', '203.0.113.1', wrong);
    const check = jest.fn(right);
    await expect(guard.run('a@test.example', '203.0.113.1', check)).rejects.toThrow('Too many');
    expect(check).not.toHaveBeenCalled();
  });

  it('counts neither correct passwords nor our own failures', async () => {
    const broken = async () => {
      throw new Error('database down');
    };
    for (let i = 0; i < 200; i++) {
      await guard.run('a@test.example', '203.0.113.1', right);
      await expect(guard.run('a@test.example', '203.0.113.1', broken)).rejects.toThrow('down');
    }
    await expect(guard.run('a@test.example', '203.0.113.1', right)).resolves.toBe('session');
  });
});
