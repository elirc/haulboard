import { createHmac, timingSafeEqual } from 'node:crypto';
import type { CarrierEvent } from '../../carriers/carrier-adapter';
import { pronghornEventSchema, toCarrierEvent } from '../../carriers/pronghorn/pronghorn.events';

/** From the contract. It counts for both directions, because clocks differ. */
const MAX_AGE_MS = 5 * 60 * 1000;

const SIGNATURE = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/;

export type SignatureProblem = 'missing' | 'malformed' | 'wrong' | 'too old';

/**
 * Checks `X-Pronghorn-Signature` against the bytes that came in. Returns null when the
 * body is from Pronghorn and fresh. See docs/carriers/pronghorn.md.
 */
export function pronghornSignatureProblem(
  secret: string,
  header: string | undefined,
  body: Buffer,
  now: number,
): SignatureProblem | null {
  if (!header) return 'missing';
  const [, seconds, digest] = SIGNATURE.exec(header) ?? [];
  if (!seconds || !digest) return 'malformed';

  const expected = createHmac('sha256', secret).update(`${seconds}.`).update(body).digest();
  if (!timingSafeEqual(expected, Buffer.from(digest, 'hex'))) return 'wrong';
  return Math.abs(now - Number(seconds) * 1000) > MAX_AGE_MS ? 'too old' : null;
}

/** One event in each request. Throws when it is not one. */
export function readPronghornWebhook(body: string): CarrierEvent[] {
  return [toCarrierEvent(pronghornEventSchema.parse(JSON.parse(body)))];
}
