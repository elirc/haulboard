import type { LookupAddress } from 'node:dns';
import type { AppConfig } from '../../config/config';
import { InvalidInputError } from '../../platform/http/errors';
import { TargetRefusedError, WebhookTargets } from './webhook-targets';

const PUBLIC: LookupAddress = { address: '1.1.1.1', family: 4 };
const PRIVATE: LookupAddress = { address: '10.0.0.5', family: 4 };

function targetsFor(found: LookupAddress[] | Error, allowed: AppConfig['WEBHOOK_TARGETS']) {
  const targets = new WebhookTargets({ WEBHOOK_TARGETS: allowed } as AppConfig);
  const resolve = jest.spyOn(targets, 'resolve');
  if (found instanceof Error) resolve.mockRejectedValue(found);
  else resolve.mockResolvedValue(found);
  return targets;
}

describe('WebhookTargets', () => {
  describe('assertAllowed', () => {
    const save = (url: string, found: LookupAddress[] | Error = [PUBLIC]) =>
      targetsFor(found, 'public').assertAllowed(url);

    it('accepts an https address that is public', async () => {
      await expect(save('https://hooks.customer.example/haulboard?key=1')).resolves.toBeUndefined();
    });

    it.each([
      ['http', 'http://hooks.customer.example/', [PUBLIC]],
      ['a password in the URL', 'https://user:pass@hooks.customer.example/', [PUBLIC]],
      ['a private address', 'https://hooks.customer.example/', [PRIVATE]],
      ['one private address among others', 'https://hooks.customer.example/', [PUBLIC, PRIVATE]],
      ['no address', 'https://hooks.customer.example/', []],
      ['an unknown name', 'https://hooks.customer.example/', new Error('ENOTFOUND')],
    ])('refuses %s', async (_, url, found) => {
      await expect(save(url, found)).rejects.toThrow(InvalidInputError);
    });

    it('says the same about a private name and one that does not exist', async () => {
      const answer = (found: LookupAddress[] | Error) =>
        save('https://postgres/', found).catch((error: Error) => error.message);
      expect(await answer([PRIVATE])).toBe(await answer(new Error('ENOTFOUND')));
    });
  });

  describe('lookupFor', () => {
    const lookUp = (targets: WebhookTargets, all: boolean) =>
      new Promise((resolve, reject) => {
        const lookup = targets.lookupFor(new URL('https://hooks.customer.example/'));
        lookup('hooks.customer.example', { all }, (error, address, family) =>
          error ? reject(error) : resolve({ address, family }),
        );
      });

    it('passes on the addresses that it checked, in both forms that Node asks for', async () => {
      const targets = targetsFor([PUBLIC], 'public');
      expect(await lookUp(targets, true)).toEqual({ address: [PUBLIC], family: undefined });
      expect(await lookUp(targets, false)).toEqual({ address: '1.1.1.1', family: 4 });
    });

    it('refuses a name that leads to a private address by now', async () => {
      await expect(lookUp(targetsFor([PRIVATE], 'public'), true)).rejects.toThrow(
        TargetRefusedError,
      );
    });

    it.each(['https://127.0.0.1/', 'https://2130706433/', 'https://[::1]/', 'https://[fd00::1]/'])(
      'refuses %s, which Node connects to without a lookup',
      (url) => {
        expect(() => targetsFor([PUBLIC], 'public').lookupFor(new URL(url))).toThrow(
          TargetRefusedError,
        );
      },
    );

    it('lets everything through on a developer machine', () => {
      const targets = targetsFor([PRIVATE], 'any');
      expect(() => targets.lookupFor(new URL('http://127.0.0.1:4000/'))).not.toThrow();
    });
  });
});
