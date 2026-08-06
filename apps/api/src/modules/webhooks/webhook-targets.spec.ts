import { createSocket, type Socket } from 'node:dgram';
import type { LookupAddress } from 'node:dns';
import { Resolver } from 'node:dns/promises';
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

  describe('resolve', () => {
    let nameServer: Socket;
    beforeAll(async () => {
      nameServer = createSocket('udp4', (query, from) => {
        const answer = answerTo(query);
        if (answer) nameServer.send(answer, from.port, from.address);
      });
      await new Promise<void>((resolve) => nameServer.bind(0, '127.0.0.1', resolve));
    });
    afterAll(() => new Promise<void>((resolve) => void nameServer.close(() => resolve())));

    const resolve = (hostname: string) => {
      const targets = new WebhookTargets({ WEBHOOK_TARGETS: 'public' } as AppConfig);
      const resolver = new Resolver();
      resolver.setServers([`127.0.0.1:${nameServer.address().port}`]);
      jest.spyOn(targets, 'newResolver').mockReturnValue(resolver);
      return targets.resolve(hostname);
    };

    it('finds a host that only has an IPv4 address', async () => {
      expect(await resolve('ipv4.customer.example')).toEqual([PUBLIC]);
    });

    it('gives up on a name server that never answers', async () => {
      const start = Date.now();
      expect(await resolve('silent.customer.example')).toEqual([]);
      expect(Date.now() - start).toBeLessThan(4500);
    });

    it.each([
      ['1.1.1.1', 4],
      ['2606:4700::1111', 6],
    ])('does not ask for %s, which is an address already', async (address, family) => {
      expect(await resolve(address)).toEqual([{ address, family }]);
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

/**
 * The smallest name server: 1.1.1.1 for the IPv4 address of `ipv4.…`, no answer at all for
 * `silent.…`, and "there is none" for the rest. The format is in RFC 1035, section 4.
 */
function answerTo(query: Buffer): Buffer | null {
  const HEADER = 12;
  const endOfName = query.indexOf(0, HEADER);
  const firstLabel = query.toString('latin1', HEADER + 1, HEADER + 1 + (query[HEADER] ?? 0));
  if (firstLabel === 'silent') return null;

  const asksForIpv4 = query.readUInt16BE(endOfName + 1) === 1;
  const found = firstLabel === 'ipv4' && asksForIpv4;
  const header = Buffer.alloc(HEADER);
  query.copy(header, 0, 0, 2); // the id of the question
  header.writeUInt16BE(0x8180, 2); // an answer without an error
  header.writeUInt16BE(1, 4); // one question
  header.writeUInt16BE(found ? 1 : 0, 6);
  const question = query.subarray(HEADER, endOfName + 5);
  // The name of the question, type A, class IN, valid for 60 seconds, 4 bytes: 1.1.1.1
  const record = Buffer.from([0xc0, HEADER, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 1, 1, 1, 1]);
  return Buffer.concat(found ? [header, question, record] : [header, question]);
}
