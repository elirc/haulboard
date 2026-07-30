import { request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { LookupFunction } from 'node:net';

const MAX_RESPONSE_BYTES = 1024;

export interface WebhookRequest {
  url: URL;
  headers: OutgoingHttpHeaders;
  body: string;
  /** From `WebhookTargets.lookupFor(url)`. */
  lookup: LookupFunction;
  /** From the name lookup to the last byte. */
  timeoutMs: number;
}

export interface WebhookAnswer {
  status: number;
  retryAfter: string | null;
  /** The first 1 KB. */
  body: string;
}

/**
 * Sends one POST. Uses `node:http` and not `fetch`, which has no way to pass a `lookup`. It
 * does not follow redirects either: the next address would not have been checked.
 */
export function postWebhook(target: WebhookRequest): Promise<WebhookAnswer> {
  const { url, headers, body, lookup, timeoutMs } = target;
  return new Promise((resolve, reject) => {
    // Once there is a status, that is the answer, also when the rest takes too long.
    let answer: (() => WebhookAnswer) | undefined;
    const signal = AbortSignal.timeout(timeoutMs);
    // No shared agent: a connection that stays open would skip the next check.
    const options = { method: 'POST', headers, lookup, signal, agent: false };

    const onAnswer = (response: IncomingMessage) => {
      const chunks: Buffer[] = [];
      let size = 0;
      answer = () => ({
        status: response.statusCode ?? 0,
        retryAfter: response.headers['retry-after'] ?? null,
        body: Buffer.concat(chunks).subarray(0, MAX_RESPONSE_BYTES).toString('utf8'),
      });
      const finish = () => answer && resolve(answer());
      response.on('data', (chunk: Buffer) => {
        chunks.push(chunk);
        size += chunk.length;
        if (size < MAX_RESPONSE_BYTES) return;
        finish();
        req.destroy();
      });
      response.on('end', finish);
      response.on('error', finish);
      response.on('close', finish);
    };
    const req =
      url.protocol === 'https:'
        ? httpsRequest(url, options, onAnswer)
        : httpRequest(url, options, onAnswer);
    req.on('error', (error) => (answer ? resolve(answer()) : reject(error)));
    req.end(body);
  });
}
