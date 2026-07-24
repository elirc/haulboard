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
import { CarrierRejected, type Rejection } from '../carrier-errors';
import {
  CarrierHttpClient,
  isPdf,
  readEach,
  readJson,
  type ClientSettings,
  type HttpAnswer,
} from '../http/carrier-http-client';
import { readRates } from '../read-rates';
import { withServiceLevel } from '../vocabulary';
import { PRONGHORN_VOCABULARY, pronghornEventSchema, toCarrierEvent } from './pronghorn.events';

const ratesAnswer = z.object({ quotes: z.array(z.unknown()) });

const quoteSchema = z.object({
  service: z.string().min(1),
  amountCents: z.number().int().nonnegative(),
  currency: z.string().length(3),
  transitDays: z.number().int().nonnegative(),
});

const shipmentAnswer = z.object({ trackingNumber: z.string().min(1), labelUrl: z.url() });

const eventsAnswer = z.object({ events: z.array(z.unknown()) });

const errorAnswer = z.object({
  error: z.object({
    code: z.string().min(1),
    fields: z.array(z.object({ field: z.string(), message: z.string() })).default([]),
  }),
});

function readRejection(answer: HttpAnswer): Rejection {
  const { code, fields } = readJson(answer, errorAnswer).error;
  return { code, message: fields.map(({ field, message }) => `${field}: ${message}`).join(', ') };
}

/** Our request with the fields that Pronghorn knows, and no others. */
function toBody({ from, to, parcels }: RateRequest) {
  return {
    from: { postalCode: from.postalCode, country: from.country },
    to: { postalCode: to.postalCode, country: to.country },
    parcels: parcels.map(({ weightGrams, lengthMm, widthMm, heightMm }) => ({
      weightGrams,
      lengthMm,
      widthMm,
      heightMm,
    })),
  };
}

const JSON_BODY = { 'Content-Type': 'application/json' };

export interface PronghornOptions {
  /** Without `/v2`. */
  baseUrl: string;
  apiKey: string;
}

/** Pronghorn Express. The contract is in docs/carriers/pronghorn.md. */
export class PronghornAdapter implements CarrierAdapter {
  readonly carrierId = 'pronghorn';
  private readonly http: CarrierHttpClient;

  constructor(
    { baseUrl, apiKey }: PronghornOptions,
    log: Pick<CarrierCallLog, 'record'>,
    settings?: Partial<ClientSettings>,
  ) {
    const headers = { 'X-Pronghorn-Key': apiKey };
    const connection = { carrierId: this.carrierId, baseUrl, headers, readRejection };
    this.http = new CarrierHttpClient(connection, log, settings);
  }

  async getRates(request: RateRequest): Promise<CarrierRate[]> {
    const { quotes } = await this.http.call({
      operation: 'get_rates',
      method: 'POST',
      url: '/v2/rates',
      headers: JSON_BODY,
      body: JSON.stringify(toBody(request)),
      canRepeat: true, // a read, although it is a POST
      interactive: true,
      read: (answer) => readJson(answer, ratesAnswer),
    });
    const readable = readRates(this.carrierId, quotes, quoteSchema);
    const rates = readable.map(({ transitDays, ...quote }) => ({
      ...quote,
      transitHours: transitDays * 24,
    }));
    return withServiceLevel(this.carrierId, PRONGHORN_VOCABULARY, rates);
  }

  createLabel(request: LabelRequest): Promise<CreatedLabel> {
    const { service, reference } = request;
    return this.http.call<CreatedLabel>({
      operation: 'create_label',
      method: 'POST',
      url: '/v2/shipments',
      headers: { ...JSON_BODY, 'Idempotency-Key': reference },
      body: JSON.stringify({ ...toBody(request), service, reference }),
      canRepeat: true, // Pronghorn returns the first shipment for a repeated key
      read: (answer) => ({ ...readJson(answer, shipmentAnswer), status: 'ready' }),
    });
  }

  async fetchLabel({ labelUrl }: { labelUrl: string | null }): Promise<LabelFile> {
    if (!labelUrl) {
      const message = 'Pronghorn labels need the URL from the booking';
      throw new CarrierRejected(this.carrierId, { code: 'NO_LABEL_URL', message });
    }
    return this.http.call<LabelFile>({
      operation: 'fetch_label',
      method: 'GET',
      url: labelUrl,
      canRepeat: true,
      read: (answer) => {
        if (!isPdf(answer)) throw new Error('Not a PDF');
        return { status: 'ready', contentType: 'application/pdf', content: answer.body };
      },
    });
  }

  voidLabel(trackingNumber: string): Promise<void> {
    return this.http.call<void>({
      operation: 'void_label',
      method: 'DELETE',
      url: `/v2/shipments/${encodeURIComponent(trackingNumber)}`,
      canRepeat: true, // voiding twice is fine
      read: () => undefined,
    });
  }

  /** One call for each parcel, one after the other. Pronghorn always sends every event. */
  async fetchTracking(trackingNumbers: string[]): Promise<CarrierEvent[]> {
    const events: CarrierEvent[] = [];
    for (const trackingNumber of trackingNumbers) {
      events.push(...(await this.eventsOf(trackingNumber)));
    }
    return events;
  }

  private async eventsOf(trackingNumber: string): Promise<CarrierEvent[]> {
    try {
      return await this.http.call({
        operation: 'fetch_tracking',
        method: 'GET',
        url: `/v2/shipments/${encodeURIComponent(trackingNumber)}/events`,
        canRepeat: true,
        read: (answer) => {
          const { events } = readJson(answer, eventsAnswer);
          const what = `an event of ${trackingNumber}`;
          return readEach(events, pronghornEventSchema, what).map(toCarrierEvent);
        },
      });
    } catch (error) {
      if (error instanceof CarrierRejected && error.code === 'NOT_FOUND') return [];
      throw error;
    }
  }
}
