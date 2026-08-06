import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { kestrelScanSchema, toCarrierEvent } from '../../carriers/kestrel/kestrel.events';
import type { WebhookContent } from './webhook-content';

const batchSchema = z.object({
  batch: z.string().min(1),
  scans: z.array(z.unknown()).min(1),
});

/** Compares `X-Kestrel-Digest` with the bytes that came in. See docs/carriers/kestrel.md. */
export function kestrelDigestMatches(
  secret: string,
  header: string | undefined,
  body: Buffer,
): boolean {
  const digest = createHmac('sha256', secret).update(body).digest('base64');
  const expected = Buffer.from(`sha256=${digest}`);
  const sent = Buffer.from(header ?? '');
  return sent.length === expected.length && timingSafeEqual(sent, expected);
}

/** A batch of scans. Throws when it is not one. */
export function readKestrelWebhook(body: string): WebhookContent {
  const { batch, scans } = batchSchema.parse(JSON.parse(body));
  const content: WebhookContent = { events: [], unreadable: [] };
  scans.forEach((scan, index) => {
    const { success, data, error } = kestrelScanSchema.safeParse(scan);
    if (success) {
      // Scans have no id of their own, so the batch and the place in it make one.
      content.events.push({ ...toCarrierEvent(data), key: `${batch}:${index}` });
    } else {
      content.unreadable.push(`scan ${index + 1}: ${z.prettifyError(error)}`);
    }
  });
  return content;
}
