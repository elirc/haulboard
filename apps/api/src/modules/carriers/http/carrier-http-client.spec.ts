import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';
import type { CallRecord } from '../carrier-call-log';
import {
  CarrierError,
  CarrierRateLimited,
  CarrierRejected,
  CarrierTimeout,
  CarrierUnavailable,
} from '../carrier-errors';
import {
  CarrierHttpClient,
  readJson,
  type CarrierCall,
  type CarrierConnection,
  type ClientSettings,
} from './carrier-http-client';

type Reply = (req: IncomingMessage, res: ServerResponse) => void;

const answer =
  (status: number, body: unknown = {}, headers: Record<string, string> = {}): Reply =>
  (_req, res) =>
    res.writeHead(status, headers).end(JSON.stringify(body));
const ok = answer(200, { value: 42 });
const down = answer(503);
const silence: Reply = () => undefined;
const stopHalfway: Reply = (_req, res) => {
  res.writeHead(200, { 'Content-Length': '100' }).write('{');
};
const hangUp: Reply = (req) => {
  req.socket.destroy();
};

const value = z.object({ value: z.number() });

describe('CarrierHttpClient', () => {
  let server: Server;
  let baseUrl: string;
  let replies: Reply[];
  let requests: { method?: string; url?: string; login?: string | string[] }[];
  let log: CallRecord[];

  beforeAll(async () => {
    server = createServer((req, res) => {
      requests.push({ method: req.method, url: req.url, login: req.headers['x-key'] });
      req.resume();
      (replies.shift() ?? ok)(req, res);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  beforeEach(() => {
    replies = [];
    requests = [];
    log = [];
  });

  const client = (
    settings: Partial<ClientSettings> = {},
    connection: Partial<CarrierConnection> = {},
  ) =>
    new CarrierHttpClient(
      { carrierId: 'acme', baseUrl, headers: { 'X-Key': 'secret' }, ...connection },
      { record: async (call) => void log.push(call) },
      { timeoutMs: 1_000, backoffMs: 1, ...settings },
    );
  const read: CarrierCall<number> = {
    operation: 'read',
    method: 'GET',
    url: '/things',
    canRepeat: true,
    read: (body) => readJson(body, value).value,
  };
  const write: CarrierCall<number> = {
    ...read,
    operation: 'write',
    method: 'POST',
    body: '{}',
    canRepeat: false,
  };
  const failure = async (call: Promise<unknown>): Promise<CarrierError> => {
    const error: unknown = await call.then(
      () => new Error('The call was expected to fail'),
      (reason: unknown) => reason,
    );
    if (error instanceof CarrierError) return error;
    throw error;
  };

  it('returns what the caller reads from the answer', async () => {
    await expect(client().call(read)).resolves.toBe(42);
    expect(requests).toEqual([{ method: 'GET', url: '/things', login: 'secret' }]);
    expect(log).toEqual([
      {
        carrierId: 'acme',
        operation: 'read',
        attempt: 1,
        outcome: 'ok',
        httpStatus: 200,
        startedAt: expect.any(Date),
        durationMs: expect.any(Number),
      },
    ]);
  });

  describe('repeating', () => {
    it('repeats a read, and logs every try', async () => {
      replies = [down, silence];
      await expect(client().call(read)).resolves.toBe(42);
      expect(log.map(({ attempt, outcome, httpStatus }) => [attempt, outcome, httpStatus])).toEqual(
        [
          [1, 'unavailable', 503],
          [2, 'timeout', null],
          [3, 'ok', 200],
        ],
      );
    });

    it('gives up after the last try', async () => {
      replies = [down, down, down];
      const error = await failure(client().call(read));
      expect(error).toBeInstanceOf(CarrierUnavailable);
      expect(requests).toHaveLength(3);
    });

    it.each([
      ['a server error', down],
      ['silence', silence],
      ['a closed connection', hangUp],
      ['an unreadable answer', answer(200, 'hello')],
    ])('does not repeat an unsafe write after %s', async (_name, reply) => {
      replies = [reply];
      const error = await failure(client().call(write));
      expect(error).toMatchObject({ temporary: true, mayHaveWorked: true });
      expect(requests).toHaveLength(1);
    });

    it('repeats an unsafe write that surely did nothing', async () => {
      replies = [answer(429, {}, { 'Retry-After': '0' })];
      await expect(client().call(write)).resolves.toBe(42);
      expect(requests).toHaveLength(2);
    });

    it.each([
      ['a rate limit', answer(429, {}, { 'Retry-After': '60' }), CarrierRateLimited],
      ['a refusal', answer(422), CarrierRejected],
    ])('remembers after %s that an earlier try may have worked', async (_name, reply, type) => {
      replies = [silence, reply];
      const error = await failure(client().call({ ...write, canRepeat: true }));
      expect(error).toBeInstanceOf(type);
      expect(error.mayHaveWorked).toBe(true);
    });

    it('does not start a try that would not fit in the budget', async () => {
      replies = [silence];
      const error = await failure(client({ budgetMs: 1_500 }).call(read));
      expect(error).toBeInstanceOf(CarrierTimeout);
      expect(requests).toHaveLength(1);
    });
  });

  it('gives up on an answer that stops halfway', async () => {
    replies = [stopHalfway];
    const error = await failure(client({ attempts: 1 }).call(read));
    expect(error).toBeInstanceOf(CarrierTimeout);
    expect(log).toMatchObject([{ outcome: 'timeout', httpStatus: 200 }]);
  });

  it('leaves a long Retry-After to the caller', async () => {
    replies = [answer(429, {}, { 'Retry-After': '120' })];
    const error = await failure(client().call(read));
    expect(error).toBeInstanceOf(CarrierRateLimited);
    expect(error).toMatchObject({ temporary: true, retryAfterMs: 120_000, mayHaveWorked: false });
    expect(requests).toHaveLength(1);
  });

  it('holds back every call until the time in Retry-After', async () => {
    let now = Date.now();
    const acme = client({ now: () => now });
    replies = [answer(429, {}, { 'Retry-After': '120' })];
    await failure(acme.call(read));

    now += 20_000;
    const error = await failure(acme.call(write));
    expect(error).toBeInstanceOf(CarrierRateLimited);
    expect(error).toMatchObject({ retryAfterMs: 100_000, mayHaveWorked: false });
    expect(requests).toHaveLength(1);

    now += 100_000;
    await expect(acme.call(read)).resolves.toBe(42);
  });

  it.each([
    ['a huge number', '99999999'],
    ['a date next year', new Date(Date.now() + 365 * 24 * 3600 * 1000).toUTCString()],
  ])('calls again after 15 minutes when Retry-After is %s', async (_case, retryAfter) => {
    let now = Date.now();
    const acme = client({ now: () => now });
    replies = [answer(429, {}, { 'Retry-After': retryAfter })];
    expect(await failure(acme.call(read))).toMatchObject({ retryAfterMs: 15 * 60_000 });

    now += 15 * 60_000;
    await expect(acme.call(read)).resolves.toBe(42);
  });

  it('gives up sooner when somebody is waiting', async () => {
    replies = [silence, silence, silence];
    const interactive = { timeoutMs: 200, budgetMs: 580 };
    const error = await failure(client({ interactive }).call({ ...read, interactive: true }));
    expect(error).toBeInstanceOf(CarrierTimeout);
    expect(requests).toHaveLength(2);
  });

  it.each([401, 403])(
    'does not blame the call when the login is refused with %i',
    async (status) => {
      replies = [answer(status), answer(status), answer(status)];
      const error = await failure(client().call(read));
      expect(error).toBeInstanceOf(CarrierUnavailable);
      expect(error).toMatchObject({
        temporary: true,
        mayHaveWorked: false,
        retryAfterMs: 5 * 60_000,
      });
      // The same login again could get us locked out.
      expect(requests).toHaveLength(1);
    },
  );

  it('says why the carrier refused, and does not ask again', async () => {
    const readRejection: CarrierConnection['readRejection'] = (body) => ({
      code: readJson(body, z.object({ error: z.string() })).error,
      message: 'Too heavy',
    });
    replies = [answer(422, { error: 'WEIGHT' }), answer(404, 'no JSON object')];
    const error = await failure(client({}, { readRejection }).call(read));
    expect(error).toBeInstanceOf(CarrierRejected);
    expect(error).toMatchObject({ code: 'WEIGHT', temporary: false });
    expect(error.message).toBe('acme refused: Too heavy (WEIGHT)');
    expect(requests).toHaveLength(1);
    expect(await failure(client({}, { readRejection }).call(read))).toMatchObject({
      code: 'HTTP_404',
    });
  });

  it('counts a refused connection as not sent', async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const { port } = closed.address() as AddressInfo;
    await new Promise((resolve) => closed.close(resolve));
    const error = await failure(client({}, { baseUrl: `http://127.0.0.1:${port}` }).call(write));
    expect(error).toBeInstanceOf(CarrierUnavailable);
    expect(error.mayHaveWorked).toBe(false);
    expect(log).toHaveLength(3);
  });

  describe('the login', () => {
    it('does not follow a redirect', async () => {
      replies = [answer(302, {}, { Location: `${baseUrl}/elsewhere` })];
      expect(await failure(client().call(read))).toMatchObject({ code: 'HTTP_302' });
      expect(requests).toHaveLength(1);
    });

    it('goes to a full URL on the same host', async () => {
      await client().call({ ...read, url: `${baseUrl}/labels/1.pdf` });
      expect(requests).toEqual([{ method: 'GET', url: '/labels/1.pdf', login: 'secret' }]);
    });

    it.each(['http://127.0.0.1:1/labels/1.pdf', 'http://other.example/1.pdf', 'labels/1.pdf'])(
      'does not go to %s',
      async (url) => {
        const error = await failure(client().call({ ...read, url }));
        expect(error).toMatchObject({ code: 'FOREIGN_URL', temporary: false });
        expect(log).toHaveLength(0);
      },
    );
  });

  it('stops calling a carrier that keeps failing, and tries one call later', async () => {
    let now = Date.now();
    const acme = client({
      attempts: 1,
      circuit: { failures: 2, openMs: 30_000 },
      now: () => now,
    });
    replies = [down, down];
    await failure(acme.call(read));
    await failure(acme.call(read));

    const error = await failure(acme.call(write));
    expect(error).toBeInstanceOf(CarrierUnavailable);
    expect(error).toMatchObject({ mayHaveWorked: false, retryAfterMs: 30_000 });
    expect(requests).toHaveLength(2);
    expect(log).toHaveLength(2);

    now += 30_000;
    await expect(acme.call(read)).resolves.toBe(42);
    await expect(acme.call(read)).resolves.toBe(42);
  });
});
