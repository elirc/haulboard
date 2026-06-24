import { startCarrier, type CarrierOptions, type RunningCarrier } from '../carrier';
import type { Journey } from '../journey';
import type { WebhookFormat } from '../webhooks';

export const toyJourney: Journey = {
  steps: ['NEW', 'MOVING', 'HOME'],
  problems: { STUCK: { after: 'MOVING' }, GONE: { after: 'MOVING', final: true } },
  depot: 'MOVING',
};

/** The smallest carrier: `POST /<number>` creates a parcel, anything else says ok. */
export function startToy(
  options: CarrierOptions = {},
  webhook: Partial<WebhookFormat> = {},
): Promise<RunningCarrier> {
  return startCarrier<null>('toy', toyJourney, options, ({ parcels }) => ({
    answer({ method, path }) {
      if (method !== 'POST') return { status: 200, body: 'ok' };
      parcels.create({
        trackingNumber: path.slice(1),
        reference: `ref-${path.slice(1)}`,
        origin: { city: 'Here', region: 'HE' },
        destination: { city: 'There', region: 'TH' },
        details: null,
      });
      return { status: 201 };
    },
    serverError: () => ({ status: 500 }),
    rateLimited: (_request, retryAfterMs) => ({
      status: 429,
      headers: { 'X-Wait-Ms': String(retryAfterMs) },
    }),
    webhook: {
      encode: (events) => JSON.stringify(events.map((event) => event.sequence)),
      sign: (_body, sentAt) => ({ 'X-Sent-At': sentAt.toISOString() }),
      ...webhook,
    },
  }));
}
