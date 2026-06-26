import {
  depotFor,
  json,
  labelPdf,
  randomCode,
  Refusal,
  startCarrier,
  type CarrierOptions,
  type Journey,
  type Parcel,
  type ParcelEvent,
  type RunningCarrier,
} from '@haulboard/carrier-kit';
import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { rateParams, ratesFor, type Product } from './rates';
import { answerRpc, checkParams, CODES, RpcError, rpcFailure } from './rpc';
import { Tokens } from './tokens';

const journey: Journey = {
  steps: ['REG', 'COL', 'HUB', 'HUB', 'OFD', 'DLV'],
  problems: {
    NDL: { after: 'OFD' },
    DMG: { after: 'HUB' },
    RTS: { after: 'HUB', final: true },
  },
  depot: 'HUB',
};

const createParams = rateParams.extend({
  product: z.enum(['SAMEDAY', 'NEXTDAY']),
  clientRef: z.string().trim().min(1),
});
const findParams = z.object({ clientRef: z.string() });
const parcelParams = z.object({ parcelRef: z.string() });

export interface KestrelOptions extends CarrierOptions {
  /** Defaults to the development client in `.env.example`. */
  clientId?: string;
  clientSecret?: string;
  webhookSecret?: string;
}

interface Details {
  product: Product;
  route: string;
}

/** The value of `X-Kestrel-Digest`. */
export function signKestrel(secret: string, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('base64')}`;
}

const toScan = ({ trackingNumber, status, occurredAt, place }: ParcelEvent) => ({
  parcelRef: trackingNumber,
  code: status,
  ts: occurredAt.getTime() / 1000,
  place: `${place.city} ${place.region}`,
});

function stateOf({ cancelled, position }: Parcel<Details>): string {
  if (cancelled) return 'CANCELLED';
  if (position.status === 'DLV') return 'DELIVERED';
  return position.step === 0 ? 'REGISTERED' : 'MOVING';
}

/** Kestrel Courier. The contract is in docs/carriers/kestrel.md. */
export function startKestrel(options: KestrelOptions = {}): Promise<RunningCarrier> {
  const {
    clientId = 'haulboard',
    clientSecret = 'dev-kestrel-secret',
    webhookSecret = 'dev-kestrel-webhook-secret',
  } = options;

  return startCarrier<Details>('kestrel', journey, options, ({ now, parcels }) => {
    const tokens = new Tokens(clientId, clientSecret, now);

    function findParcel(params: unknown): Parcel<Details> {
      const { parcelRef } = checkParams(parcelParams, params);
      const parcel = parcels.find(parcelRef);
      if (!parcel) throw new RpcError(CODES.unknownParcel, `no parcel ${parcelRef}`);
      return parcel;
    }

    /** Does not look at `clientRef`: calling this twice makes two parcels. */
    function create(params: unknown) {
      const { from, to, parcels: items, product, clientRef } = checkParams(createParams, params);
      if (!ratesFor({ from, to, parcels: items }).some((rate) => rate.product === product)) {
        const fields = [{ field: 'product', message: 'Not available on this route' }];
        throw new RpcError(CODES.invalidParams, 'invalid params', { fields });
      }
      let trackingNumber: string;
      do {
        trackingNumber = `KC-${randomCode(6)}`;
      } while (parcels.find(trackingNumber));
      const parcel = parcels.create({
        trackingNumber,
        reference: clientRef,
        origin: depotFor(from.postcode),
        destination: depotFor(to.postcode),
        details: { product, route: `${from.postcode} to ${to.postcode}` },
      });
      return { parcelRef: trackingNumber, state: stateOf(parcel) };
    }

    function find(params: unknown) {
      const { clientRef } = checkParams(findParams, params);
      const match = parcels.all().find((parcel) => {
        return parcel.reference === clientRef && !parcel.cancelled;
      });
      return match ? { parcelRef: match.trackingNumber, state: stateOf(match) } : null;
    }

    function label(params: unknown) {
      const { cancelled, trackingNumber, reference, details } = findParcel(params);
      if (cancelled) throw new RpcError(CODES.wrongState, `${trackingNumber} is cancelled`);
      const lines = ['KESTREL COURIER', details.product, details.route, trackingNumber];
      return { format: 'PDF', content: labelPdf([...lines, reference]).toString('base64') };
    }

    function cancel(params: unknown) {
      const parcel = findParcel(params);
      if (!parcels.cancel(parcel)) {
        throw new RpcError(CODES.wrongState, `${parcel.trackingNumber} has been collected`);
      }
      return { state: stateOf(parcel) };
    }

    function run(method: string, params: unknown): unknown {
      switch (method) {
        case 'rates.list':
          return ratesFor(checkParams(rateParams, params));
        case 'parcels.create':
          return create(params);
        case 'parcels.find':
          return find(params);
        case 'parcels.label':
          return label(params);
        case 'parcels.cancel':
          return cancel(params);
        case 'parcels.track':
          return { scans: findParcel(params).events.map(toScan) };
        default:
          throw new RpcError(CODES.unknownMethod, `no method ${method}`);
      }
    }

    return {
      answer({ method, path, headers, body }) {
        const route = `${method} ${path}`;
        if (route === 'POST /oauth/token') return tokens.issue(body);
        if (route !== 'POST /rpc') throw new Refusal(json(404, { error: 'not_found' }));
        if (!tokens.isValid(headers.authorization)) {
          return rpcFailure(body, new RpcError(CODES.invalidToken, 'token expired or unknown'));
        }
        return answerRpc(body, run);
      },

      serverError: ({ path, body }) =>
        path === '/rpc'
          ? rpcFailure(body, new RpcError(CODES.upstream, 'upstream'))
          : json(503, { error: 'temporarily_unavailable' }),

      // Tokens have a limit of their own.
      countsTowardsLimit: ({ path }) => path === '/rpc',
      rateLimited: ({ body }, retryAfterMs) =>
        rpcFailure(
          body,
          new RpcError(CODES.tooManyRequests, 'too many requests', { retryAfterMs }),
        ),

      webhook: {
        maxBatch: 100,
        lingerMs: 300,
        // A new name for every try, also when the scans were sent before.
        encode: (events) => {
          const day = now().toISOString().slice(0, 10).replaceAll('-', '');
          return JSON.stringify({ batch: `b_${day}_${randomCode(6)}`, scans: events.map(toScan) });
        },
        sign: (body) => ({ 'X-Kestrel-Digest': signKestrel(webhookSecret, body) }),
      },

      reset: () => tokens.clear(),
    };
  });
}
