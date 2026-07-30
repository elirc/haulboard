import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo, LookupFunction } from 'node:net';
import { postWebhook } from './webhook-request';

/** The name does not exist, so these requests only arrive because of our own lookup. */
const HOST = 'receiver.customer.example';

describe('postWebhook', () => {
  let server: Server;
  let port: number;
  let answer: RequestListener;
  let calls: number;

  beforeAll(async () => {
    server = createServer((req, res) => {
      calls += 1;
      answer(req, res);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });
  beforeEach(() => {
    calls = 0;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const toReceiver: LookupFunction = (_, options, callback) => {
    if (options.all) callback(null, [{ address: '127.0.0.1', family: 4 }]);
    else callback(null, '127.0.0.1', 4);
  };
  const post = (changes: { lookup?: LookupFunction; timeoutMs?: number } = {}) =>
    postWebhook({
      url: new URL(`http://${HOST}:${port}/hook?key=1`),
      headers: { 'X-Test': 'yes' },
      body: '{"name":"Zoë"}',
      lookup: toReceiver,
      timeoutMs: 5000,
      ...changes,
    });

  it('connects to the address from the lookup, with the name as the host', async () => {
    const seen = new Promise((resolve) => {
      answer = async (req, res) => {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const { method, url, headers } = req;
        resolve({ method, url, host: headers.host, body: Buffer.concat(chunks).toString() });
        res.writeHead(202, { 'Retry-After': '7' }).end('thanks');
      };
    });
    expect(await post()).toEqual({ status: 202, retryAfter: '7', body: 'thanks' });
    expect(await seen).toEqual({
      method: 'POST',
      url: '/hook?key=1',
      host: `${HOST}:${port}`,
      body: '{"name":"Zoë"}',
    });
  });

  it('does not send anything when the lookup refuses', async () => {
    const lookup: LookupFunction = (_, __, callback) => callback(new Error('Not there'), '');
    await expect(post({ lookup })).rejects.toThrow('Not there');
    expect(calls).toBe(0);
  });

  it('asks for the address again for each request', async () => {
    answer = (_, res) => res.end();
    const lookup = jest.fn(toReceiver);
    await post({ lookup });
    await post({ lookup });
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('does not follow a redirect', async () => {
    answer = (_, res) => res.writeHead(307, { Location: '/other' }).end();
    expect(await post()).toMatchObject({ status: 307 });
    expect(calls).toBe(1);
  });

  it('keeps the first 1 KB of a long answer', async () => {
    answer = (_, res) => res.writeHead(500).end('x'.repeat(500_000));
    expect(await post()).toMatchObject({ status: 500, body: 'x'.repeat(1024) });
  });

  it('gives up on a receiver that does not answer', async () => {
    answer = () => undefined;
    await expect(post({ timeoutMs: 200 })).rejects.toMatchObject({ code: 'ABORT_ERR' });
  });

  it('counts the status when only the rest of the answer takes too long', async () => {
    answer = (_, res) => res.writeHead(200).write('half');
    expect(await post({ timeoutMs: 1500 })).toMatchObject({ status: 200 });
  });
});
