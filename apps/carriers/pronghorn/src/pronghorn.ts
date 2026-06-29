import {
  depotFor,
  json,
  labelPdf,
  randomDigits,
  Refusal,
  startCarrier,
  type CarrierAnswer,
  type CarrierOptions,
  type CarrierRequest,
  type Journey,
  type Parcel,
  type ParcelEvent,
  type RunningCarrier,
} from '@haulboard/carrier-kit';
import { createHmac } from 'node:crypto';
import { quote } from './rates';
import { invalid, parseBody, rateRequest, shipmentRequest, type Service } from './schemas';

const journey: Journey = {
  steps: [
    'LABEL_CREATED',
    'COLLECTED',
    'IN_TRANSIT',
    'IN_TRANSIT',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
  ],
  problems: {
    ATTEMPT_FAILED: { after: 'OUT_FOR_DELIVERY' },
    DAMAGED: { after: 'IN_TRANSIT' },
    LOST: { after: 'IN_TRANSIT', final: true },
  },
  depot: 'IN_TRANSIT',
};

const KEY_LIFETIME_MS = 24 * 60 * 60 * 1000;

export interface PronghornOptions extends CarrierOptions {
  /** Defaults to the development key in `.env.example`. */
  apiKey?: string;
  webhookSecret?: string;
}

interface Details {
  service: Service;
  route: string;
}

/** The value of `X-Pronghorn-Signature`. */
export function signPronghorn(secret: string, body: string, sentAt: Date): string {
  const time = Math.floor(sentAt.getTime() / 1000);
  const digest = createHmac('sha256', secret).update(`${time}.${body}`).digest('hex');
  return `t=${time},v1=${digest}`;
}

const refuse = (status: number, code: string) => new Refusal(json(status, { error: { code } }));

const toWire = ({ id, trackingNumber, status, sequence, occurredAt, place }: ParcelEvent) => ({
  eventId: `pxe_${id.toString(36)}`,
  trackingNumber,
  status,
  sequence,
  occurredAt: occurredAt.toISOString().replace('.000Z', 'Z'),
  location: place,
});

/** Pronghorn Express. The contract is in docs/carriers/pronghorn.md. */
export function startPronghorn(options: PronghornOptions = {}): Promise<RunningCarrier> {
  const apiKey = options.apiKey ?? 'dev-pronghorn-key';
  const webhookSecret = options.webhookSecret ?? 'dev-pronghorn-webhook-secret';

  return startCarrier<Details>('pronghorn', journey, options, ({ now, parcels }) => {
    /** The first request and answer for each Idempotency-Key. */
    const firstAnswers = new Map<string, { at: number; body: string; answer: CarrierAnswer }>();

    function findParcel(trackingNumber: string): Parcel<Details> {
      const parcel = parcels.find(trackingNumber);
      if (!parcel) throw refuse(404, 'NOT_FOUND');
      return parcel;
    }

    function createShipment(request: CarrierRequest): CarrierAnswer {
      const key = request.headers['idempotency-key'];
      if (typeof key !== 'string' || key === '') {
        throw invalid([{ field: 'Idempotency-Key', message: 'This header is required' }]);
      }
      const shipment = parseBody(shipmentRequest, request.body);
      const { from, to, service, reference } = shipment;
      // Written from the checked fields, so that spacing and order make no difference.
      const body = JSON.stringify(shipment);

      const first = firstAnswers.get(key);
      if (first && now().getTime() - first.at < KEY_LIFETIME_MS) {
        if (first.body !== body) throw refuse(409, 'KEY_REUSED');
        return first.answer;
      }

      let trackingNumber: string;
      do {
        trackingNumber = `PX${randomDigits(9)}`;
      } while (parcels.find(trackingNumber));
      parcels.create({
        trackingNumber,
        reference,
        origin: depotFor(from.postalCode),
        destination: depotFor(to.postalCode),
        details: { service, route: `${from.postalCode} to ${to.postalCode}` },
      });

      const labelUrl = `${request.origin}/labels/${trackingNumber}.pdf`;
      const answer = json(201, { trackingNumber, labelUrl, service });
      firstAnswers.set(key, { at: now().getTime(), body, answer });
      return answer;
    }

    function voidLabel(parcel: Parcel<Details>): CarrierAnswer {
      if (!parcels.cancel(parcel)) throw refuse(409, 'ALREADY_COLLECTED');
      return { status: 204 };
    }

    function downloadLabel(parcel: Parcel<Details>): CarrierAnswer {
      if (parcel.cancelled) throw refuse(404, 'NOT_FOUND');
      const { trackingNumber, reference, details } = parcel;
      const lines = ['PRONGHORN EXPRESS', details.service, details.route, trackingNumber];
      return {
        status: 200,
        headers: { 'Content-Type': 'application/pdf' },
        body: labelPdf([...lines, `Ref ${reference}`]),
      };
    }

    return {
      answer(request) {
        const { method, path, headers, body } = request;
        if (headers['x-pronghorn-key'] !== apiKey) throw refuse(401, 'UNAUTHORIZED');

        const route = `${method} ${path}`;
        if (route === 'POST /v2/rates') {
          return json(200, { quotes: quote(parseBody(rateRequest, body)) });
        }
        if (route === 'POST /v2/shipments') return createShipment(request);

        const [, voided] = /^DELETE \/v2\/shipments\/(\w+)$/.exec(route) ?? [];
        if (voided) return voidLabel(findParcel(voided));
        const [, tracked] = /^GET \/v2\/shipments\/(\w+)\/events$/.exec(route) ?? [];
        if (tracked) return json(200, { events: findParcel(tracked).events.map(toWire) });
        const [, labelled] = /^GET \/labels\/(\w+)\.pdf$/.exec(route) ?? [];
        if (labelled) return downloadLabel(findParcel(labelled));

        throw refuse(404, 'NOT_FOUND');
      },

      serverError: () => json(503, { error: { code: 'UNAVAILABLE' } }),

      rateLimited: (_request, retryAfterMs) =>
        json(
          429,
          { error: { code: 'RATE_LIMITED' } },
          { 'Retry-After': String(Math.ceil(retryAfterMs / 1000)) },
        ),

      webhook: {
        encode: (events) => JSON.stringify(events.map(toWire)[0]),
        sign: (body, sentAt) => ({
          'X-Pronghorn-Signature': signPronghorn(webhookSecret, body, sentAt),
        }),
      },

      reset: () => firstAnswers.clear(),
    };
  });
}
