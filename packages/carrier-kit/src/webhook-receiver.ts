import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readRequest } from './http';

export interface ReceivedWebhook {
  headers: IncomingHttpHeaders;
  body: string;
}

export interface WebhookReceiver {
  url: string;
  received: ReceivedWebhook[];
  /** The status to answer with, given the number of this request (1 for the first). Null never answers. */
  answerWith(status: (count: number) => number | null): void;
  close(): Promise<void>;
}

/** Stands in for Haulboard in the carriers' own tests. */
export async function startWebhookReceiver(): Promise<WebhookReceiver> {
  const received: ReceivedWebhook[] = [];
  let status: (count: number) => number | null = () => 200;

  const server = createServer(async (req, res) => {
    const { headers, body } = await readRequest(req);
    received.push({ headers, body });
    const code = status(received.length);
    if (code !== null) res.writeHead(code).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/webhooks`,
    received,
    answerWith(next) {
      status = next;
    },
    async close() {
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await closed;
    },
  };
}
