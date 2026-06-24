import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';

export interface CarrierRequest {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
  body: string;
  /** The address the caller used, for links in answers. */
  origin: string;
}

export interface CarrierAnswer {
  status: number;
  headers?: Record<string, string>;
  body?: string | Buffer;
}

export function json(
  status: number,
  value: unknown,
  headers: Record<string, string> = {},
): CarrierAnswer {
  return {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(value),
  };
}

export async function readRequest(req: IncomingMessage): Promise<CarrierRequest> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return {
    method: req.method ?? 'GET',
    path: (req.url ?? '/').split('?')[0] ?? '/',
    headers: req.headers,
    body: Buffer.concat(chunks).toString('utf8'),
    origin: `http://${req.headers.host ?? 'localhost'}`,
  };
}

export function writeAnswer(res: ServerResponse, answer: CarrierAnswer): void {
  if (res.destroyed) return;
  res.writeHead(answer.status, answer.headers);
  res.end(answer.body);
}
