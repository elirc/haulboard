import { z } from 'zod';
import type {
  CarrierAdapter,
  CarrierEvent,
  CarrierRate,
  CreatedLabel,
  LabelFile,
  LabelRequest,
  RateRequest,
} from '../carrier-adapter';
import type { CarrierCallLog } from '../carrier-call-log';
import { CarrierRejected } from '../carrier-errors';
import {
  CarrierHttpClient,
  isPdf,
  readEach,
  type ClientSettings,
} from '../http/carrier-http-client';
import { decimalToCents } from '../money';
import { readRates } from '../read-rates';
import { meaningOf, withServiceLevel, type Vocabulary } from '../vocabulary';
import { fromChicagoTime, toChicagoTime } from './chicago-time';
import { element, readXml, textElement } from './tidewater.xml';

const VOCABULARY: Vocabulary = {
  services: { 'LTL-STD': 'economy', 'LTL-PRI': 'standard' },
  events: {
    BK: [null, 'The transport was booked'],
    AF: ['picked_up', 'Tidewater picked up the goods'],
    X1: ['in_transit', 'The goods arrived at a terminal'],
    X4: ['in_transit', 'The goods left a terminal'],
    OD: ['out_for_delivery', 'A driver took the goods out'],
    D1: ['delivered', 'The goods were delivered'],
    A3: ['exception', 'The receiver refused the goods'],
    A7: ['exception', 'The goods were damaged on the way'],
    CA: ['exception', 'The delivery appointment was missed'],
  },
};

/** Tidewater refuses to track more in one request. */
const TRACK_LIMIT = 50;

const rateResponse = z.object({ Rate: z.array(z.unknown()).default([]) });

const rateSchema = z.object({
  code: z.string().min(1),
  days: z.string().regex(/^\d+$/).transform(Number),
  Total: z.object({ currency: z.string().length(3), '#text': decimalToCents }),
});

const labelStatus = z.enum(['PENDING', 'READY', 'CANCELLED']);

const bookingResponse = z.object({
  ProNumber: z.string().min(1),
  Label: z.object({ status: labelStatus }),
});

const labelResponse = z
  .object({ status: labelStatus, Url: z.url().optional() })
  .refine(({ status, Url }) => status !== 'READY' || Url !== undefined, 'A ready label has a Url');

const cancelResponse = z.object({ status: z.literal('CANCELLED') });

const chicagoTime = z.string().transform((text, context) => {
  const moment = fromChicagoTime(text);
  if (moment) return moment;
  context.addIssue({ code: 'custom', message: 'Not a time' });
  return z.NEVER;
});

const trackResponse = z.object({
  Shipment: z
    .array(z.object({ pro: z.string().min(1), Event: z.array(z.unknown()).default([]) }))
    .default([]),
});

const eventSchema = z.object({
  id: z.string().min(1),
  code: z.string().min(1),
  at: chicagoTime,
  // The code matters more than the place, so a strange place does not cost us the event.
  city: z.string().optional().catch(undefined),
  state: z.string().optional().catch(undefined),
});

function toCarrierEvent(pro: string, event: z.infer<typeof eventSchema>): CarrierEvent {
  return {
    key: event.id,
    trackingNumber: pro,
    code: event.code,
    ...meaningOf(VOCABULARY, event.code),
    city: event.city ?? null,
    region: event.state ?? null,
    occurredAt: event.at,
  };
}

/** Origin, Destination and Handling, the same for rates and bookings. */
function goods({ from, to, parcels }: RateRequest): string[] {
  const units = parcels.map(({ weightGrams, lengthMm, widthMm, heightMm }) =>
    element('Unit', {
      weightKg: weightGrams / 1000,
      lengthCm: lengthMm / 10,
      widthCm: widthMm / 10,
      heightCm: heightMm / 10,
    }),
  );
  return [
    element('Origin', { zip: from.postalCode, country: from.country }),
    element('Destination', { zip: to.postalCode, country: to.country }),
    element('Handling', {}, ...units),
  ];
}

export interface TidewaterOptions {
  /** Without `/gateway`. */
  baseUrl: string;
  user: string;
  password: string;
}

interface Operation<T> {
  /** The name in the call log. */
  operation: string;
  request: string;
  /** The root element of a good answer. */
  answer: string;
  schema: z.ZodType<T>;
  interactive?: boolean;
}

/** Tidewater Freight. The contract is in docs/carriers/tidewater.md. */
export class TidewaterAdapter implements CarrierAdapter {
  readonly carrierId = 'tidewater';
  private readonly http: CarrierHttpClient;

  constructor(
    { baseUrl, user, password }: TidewaterOptions,
    log: Pick<CarrierCallLog, 'record'>,
    settings?: Partial<ClientSettings>,
  ) {
    const login = Buffer.from(`${user}:${password}`).toString('base64');
    const headers = { Authorization: `Basic ${login}` };
    this.http = new CarrierHttpClient(
      { carrierId: this.carrierId, baseUrl, headers },
      log,
      settings,
    );
  }

  async getRates(request: RateRequest): Promise<CarrierRate[]> {
    const { Rate } = await this.send({
      operation: 'get_rates',
      request: element('RateRequest', {}, ...goods(request)),
      answer: 'RateResponse',
      schema: rateResponse,
      interactive: true,
    });
    const readable = readRates(this.carrierId, Rate, rateSchema);
    const rates = readable.map(({ code, days, Total }) => ({
      service: code,
      amountCents: Total['#text'],
      currency: Total.currency,
      transitHours: days * 24,
    }));
    return withServiceLevel(this.carrierId, VOCABULARY, rates);
  }

  async createLabel(request: LabelRequest): Promise<CreatedLabel> {
    const { reference, service } = request;
    const { ProNumber, Label } = await this.send({
      operation: 'create_label',
      request: element('BookingRequest', { reference, rateCode: service }, ...goods(request)),
      answer: 'BookingResponse',
      schema: bookingResponse,
    });
    if (Label.status === 'CANCELLED') {
      // It looks like a booking, but it is an old one that nobody will pick up.
      const message = `The booking for ${reference} was cancelled, so it needs a new reference`;
      throw new CarrierRejected(this.carrierId, { code: 'REFERENCE_USED', message });
    }
    const status = Label.status === 'READY' ? 'ready' : 'pending';
    return { trackingNumber: ProNumber, status, labelUrl: null };
  }

  async fetchLabel({ trackingNumber }: { trackingNumber: string }): Promise<LabelFile> {
    const { status, Url } = await this.send({
      operation: 'label_status',
      request: element('LabelRequest', {}, textElement('ProNumber', trackingNumber)),
      answer: 'LabelResponse',
      schema: labelResponse,
    });
    if (status === 'CANCELLED') {
      const message = `The booking ${trackingNumber} was cancelled`;
      throw new CarrierRejected(this.carrierId, { code: 'LABEL_CANCELLED', message });
    }
    if (!Url) return { status: 'pending' };
    return this.http.call<LabelFile>({
      operation: 'fetch_label',
      method: 'GET',
      url: Url,
      canRepeat: true,
      read: (answer) => {
        if (isPdf(answer)) {
          return { status: 'ready', contentType: 'application/pdf', content: answer.body };
        }
        // A failed download is a 200 with a Fault, like everything else.
        return readXml(answer, 'Fault', z.never());
      },
    });
  }

  async voidLabel(trackingNumber: string): Promise<void> {
    await this.send({
      operation: 'void_label',
      request: element('CancelRequest', {}, textElement('ProNumber', trackingNumber)),
      answer: 'CancelResponse',
      schema: cancelResponse,
    });
  }

  /**
   * Tidewater filters `since` by when it recorded an event, in whole minutes. The minute
   * itself is included, so rounding down does not lose anything.
   */
  async fetchTracking(trackingNumbers: string[], since?: Date): Promise<CarrierEvent[]> {
    const events: CarrierEvent[] = [];
    for (let start = 0; start < trackingNumbers.length; start += TRACK_LIMIT) {
      const numbers = trackingNumbers.slice(start, start + TRACK_LIMIT);
      const { Shipment } = await this.send({
        operation: 'fetch_tracking',
        request: element(
          'TrackRequest',
          since ? { since: toChicagoTime(since) } : {},
          ...numbers.map((number) => textElement('ProNumber', number)),
        ),
        answer: 'TrackResponse',
        schema: trackResponse,
      });
      for (const { pro, Event } of Shipment) {
        const readable = readEach(Event, eventSchema, `an event of ${pro}`);
        events.push(...readable.map((event) => toCarrierEvent(pro, event)));
      }
    }
    return events;
  }

  private send<T>({ operation, request, answer, schema, interactive }: Operation<T>): Promise<T> {
    return this.http.call<T>({
      operation,
      method: 'POST',
      url: '/gateway',
      headers: { 'Content-Type': 'application/xml' },
      body: request,
      // Everything can be sent twice. A booking is found again by its reference, and
      // cancelling twice is fine.
      canRepeat: true,
      interactive,
      read: (body) => readXml(body, answer, schema),
    });
  }
}
