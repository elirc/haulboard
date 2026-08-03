import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface ReceivedRequest {
  path: string;
  headers: IncomingHttpHeaders;
  body: string;
}

/** A customer's server: a real one, on this machine. */
export interface Receiver {
  url: string;
  received: ReceivedRequest[];
  /** What it does with a request. Answers 200 until a test changes it. */
  answer: (res: ServerResponse, request: ReceivedRequest) => void;
  /** Also hears about a caller that never gets as far as a request. */
  onConnection(listener: () => void): void;
  reset(): void;
  close(): Promise<void>;
}

export async function startReceiver(): Promise<Receiver> {
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const { url: path = '', headers } = req;
    const request = { path, headers, body: Buffer.concat(chunks).toString('utf8') };
    receiver.received.push(request);
    receiver.answer(res, request);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const receiver: Receiver = {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`,
    received: [],
    answer: ok,
    onConnection: (listener) => void server.on('connection', listener),
    reset() {
      receiver.received = [];
      receiver.answer = ok;
    },
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
  return receiver;
}

const ok: Receiver['answer'] = (res) => {
  res.end('ok');
};
