import {
  depotFor,
  labelPdf,
  randomDigits,
  startCarrier,
  type CarrierAnswer,
  type CarrierOptions,
  type Journey,
  type Parcel,
  type ParcelEvent,
  type RunningCarrier,
} from '@haulboard/carrier-kit';
import { fromChicago, toChicago } from './chicago-time';
import {
  bookingRequest,
  check,
  proNumberRequest,
  rate,
  rateRequest,
  trackRequest,
  type RateCode,
} from './operations';
import { element, escapeXml, fault, parseXml, refuse, xmlAnswer } from './xml';

const journey: Journey = {
  steps: ['BK', 'AF', 'X1', 'X4', 'X1', 'OD', 'D1'],
  problems: {
    A3: { after: 'OD' },
    A7: { after: 'X1' },
    CA: { after: 'OD' },
  },
  depot: 'X1',
};

export interface TidewaterOptions extends CarrierOptions {
  /** Defaults to the development login in `.env.example`. */
  user?: string;
  password?: string;
  /** How long after booking the label is ready. 3 seconds by default. */
  labelDelayMs?: number;
}

interface Details {
  rateCode: RateCode;
  route: string;
}

/** An event as Tidewater's own systems know it. */
interface Recorded {
  event: ParcelEvent;
  recordedAt: Date;
}

/** Tidewater Freight. The contract is in docs/carriers/tidewater.md. */
export function startTidewater(options: TidewaterOptions = {}): Promise<RunningCarrier> {
  const { user = 'haulboard', password = 'dev-tidewater-password' } = options;
  const { labelDelayMs = 3_000 } = options;
  const login = `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;

  return startCarrier<Details>('tidewater', journey, options, ({ now, parcels, random }) => {
    /** What polling can see. Behind the parcel store when events are held back. */
    let recorded: Recorded[] = [];

    function findBooking(proNumber: string): Parcel<Details> {
      const parcel = parcels.find(proNumber);
      if (!parcel) throw refuse('VAL-004', `No booking ${proNumber}`);
      return parcel;
    }

    function labelStatus(parcel: Parcel<Details>): 'PENDING' | 'READY' | 'CANCELLED' {
      if (parcel.cancelled) return 'CANCELLED';
      const age = now().getTime() - parcel.createdAt.getTime();
      return age >= labelDelayMs ? 'READY' : 'PENDING';
    }

    function book(content: unknown): string {
      const { reference, rateCode, Origin, Destination } = check(bookingRequest, content);
      let parcel = parcels.all().find((earlier) => earlier.reference === reference);
      if (!parcel) {
        let trackingNumber: string;
        do {
          trackingNumber = `TW-${randomDigits(10)}`;
        } while (parcels.find(trackingNumber));
        parcel = parcels.create({
          trackingNumber,
          reference,
          origin: depotFor(Origin.zip),
          destination: depotFor(Destination.zip),
          details: { rateCode, route: `${Origin.zip} to ${Destination.zip}` },
        });
      }
      return element(
        'BookingResponse',
        {},
        element('ProNumber', {}, parcel.trackingNumber),
        element('Label', { status: labelStatus(parcel) }),
      );
    }

    function label(content: unknown, origin: string): string {
      const parcel = findBooking(check(proNumberRequest, content).ProNumber[0]);
      const status = labelStatus(parcel);
      if (status !== 'READY') return element('LabelResponse', { status });
      const url = `${origin}/labels/${parcel.trackingNumber}.pdf`;
      return element('LabelResponse', { status }, element('Url', {}, escapeXml(url)));
    }

    function cancel(content: unknown): string {
      const parcel = findBooking(check(proNumberRequest, content).ProNumber[0]);
      if (!parcels.cancel(parcel)) {
        throw refuse('VAL-005', `${parcel.trackingNumber} has been picked up`);
      }
      return element('CancelResponse', { status: 'CANCELLED' });
    }

    function track(content: unknown): string {
      const { since, ProNumber } = check(trackRequest, content);
      const from = since ? fromChicago(since) : new Date(0);
      const shipments = [...new Set(ProNumber)]
        .filter((proNumber) => parcels.find(proNumber))
        .map((pro) => {
          const events = recorded
            .filter(({ event, recordedAt }) => event.trackingNumber === pro && recordedAt >= from)
            .map(({ event: { id, status, occurredAt, place } }) =>
              element('Event', {
                id,
                code: status,
                at: toChicago(occurredAt),
                city: place.city,
                state: place.region,
              }),
            );
          return element('Shipment', { pro }, ...shuffle(events));
        });
      return element('TrackResponse', {}, ...shipments);
    }

    function shuffle<T>(items: T[]): T[] {
      const order = random.stream('order');
      return items
        .map((item) => ({ item, place: order.next() }))
        .sort((a, b) => a.place - b.place)
        .map(({ item }) => item);
    }

    function downloadLabel(proNumber: string): CarrierAnswer {
      const parcel = findBooking(proNumber);
      if (labelStatus(parcel) !== 'READY') throw refuse('VAL-006', 'There is no label');
      const { trackingNumber, reference, details } = parcel;
      return {
        status: 200,
        headers: { 'Content-Type': 'application/pdf' },
        body: labelPdf([
          'TIDEWATER FREIGHT',
          details.rateCode,
          details.route,
          `PRO ${trackingNumber}`,
          `Ref ${reference}`,
        ]),
      };
    }

    return {
      answer({ method, path, headers, body, origin }) {
        if (headers.authorization !== login) throw refuse('AUT-001', 'Wrong user or password');

        const [, labelled] = /^GET \/labels\/([\w-]+)\.pdf$/.exec(`${method} ${path}`) ?? [];
        if (labelled) return downloadLabel(labelled);
        if (method !== 'POST' || path !== '/gateway') {
          throw refuse('VAL-003', 'Send a POST to /gateway');
        }

        const { operation, content } = parseXml(body);
        switch (operation) {
          case 'RateRequest': {
            const rates = rate(check(rateRequest, content)).map(({ code, days, total }) =>
              element('Rate', { code, days }, element('Total', { currency: 'USD' }, total)),
            );
            return xmlAnswer(element('RateResponse', {}, ...rates));
          }
          case 'BookingRequest':
            return xmlAnswer(book(content));
          case 'LabelRequest':
            return xmlAnswer(label(content, origin));
          case 'CancelRequest':
            return xmlAnswer(cancel(content));
          case 'TrackRequest':
            return xmlAnswer(track(content));
          default:
            throw refuse('VAL-003', `Unknown operation ${operation}`);
        }
      },

      serverError: () => fault('SYS-500', 'Host unavailable'),
      rateLimited: () => fault('THR-001', 'Too many requests'),
      publish: (event) => recorded.push({ event, recordedAt: now() }),
      reset: () => {
        recorded = [];
      },
    };
  });
}
