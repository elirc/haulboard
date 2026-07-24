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
import { CarrierError, CarrierRejected } from '../carrier-errors';
import { isPdf, readEach, type ClientSettings } from '../http/carrier-http-client';
import { decimalToCents } from '../money';
import { readRates } from '../read-rates';
import { withServiceLevel } from '../vocabulary';
import type { KestrelLogin } from './kestrel-auth';
import { KestrelRpc, UNKNOWN_PARCEL } from './kestrel-rpc';
import { KESTREL_VOCABULARY, kestrelScanSchema, toCarrierEvent } from './kestrel.events';

const rateSchema = z.object({
  product: z.string().min(1),
  price: decimalToCents,
  currency: z.string().length(3),
  etaHours: z.number().int().nonnegative(),
});

const parcelResult = z.object({ parcelRef: z.string().min(1) });

const labelResult = z.object({
  content: z
    .base64()
    .transform((text) => Buffer.from(text, 'base64'))
    .refine((body) => isPdf({ body }), 'Not a PDF'),
});

const cancelResult = z.object({ state: z.literal('CANCELLED') });

const trackResult = z.object({ scans: z.array(z.unknown()) });

function toParams({ from, to, parcels }: RateRequest) {
  return {
    from: { postcode: from.postalCode, country: from.country },
    to: { postcode: to.postalCode, country: to.country },
    parcels: parcels.map(({ weightGrams, lengthMm, widthMm, heightMm }) => ({
      kg: weightGrams / 1000,
      cm: [lengthMm / 10, widthMm / 10, heightMm / 10],
    })),
  };
}

/** Kestrel Courier. The contract is in docs/carriers/kestrel.md. */
export class KestrelAdapter implements CarrierAdapter {
  readonly carrierId = 'kestrel';
  private readonly rpc: KestrelRpc;

  constructor(
    login: KestrelLogin,
    log: Pick<CarrierCallLog, 'record'>,
    settings?: Partial<ClientSettings>,
  ) {
    this.rpc = new KestrelRpc(login, log, settings);
  }

  async getRates(request: RateRequest): Promise<CarrierRate[]> {
    const result = await this.rpc.call({
      operation: 'get_rates',
      method: 'rates.list',
      params: toParams(request),
      result: z.array(z.unknown()),
      canRepeat: true,
      interactive: true,
    });
    const rates = readRates(this.carrierId, result, rateSchema).map((rate) => ({
      service: rate.product,
      amountCents: rate.price,
      currency: rate.currency,
      transitHours: rate.etaHours,
    }));
    return withServiceLevel(this.carrierId, KESTREL_VOCABULARY, rates);
  }

  /**
   * Kestrel creates a second parcel when it is asked twice. So we look first, because an
   * earlier try of the same job may have worked, and create only once. After a failure
   * the job waits, comes back, and looks again.
   */
  async createLabel(request: LabelRequest): Promise<CreatedLabel> {
    const earlier = await this.findParcel(request.reference).catch((error: unknown) => {
      // Without an answer, we do not know what an earlier try of the job did.
      if (error instanceof CarrierError) error.mayHaveWorked = true;
      throw error;
    });
    return toLabel(earlier ?? (await this.createParcel(request)));
  }

  async fetchLabel({ trackingNumber }: { trackingNumber: string }): Promise<LabelFile> {
    const { content } = await this.rpc.call({
      operation: 'fetch_label',
      method: 'parcels.label',
      params: { parcelRef: trackingNumber },
      result: labelResult,
      canRepeat: true,
    });
    return { status: 'ready', contentType: 'application/pdf', content };
  }

  async voidLabel(trackingNumber: string): Promise<void> {
    await this.rpc.call({
      operation: 'void_label',
      method: 'parcels.cancel',
      params: { parcelRef: trackingNumber },
      result: cancelResult,
      canRepeat: true, // cancelling twice is fine
    });
  }

  /** One call for each parcel, one after the other. Kestrel always sends every scan. */
  async fetchTracking(trackingNumbers: string[]): Promise<CarrierEvent[]> {
    const events: CarrierEvent[] = [];
    for (const parcelRef of trackingNumbers) events.push(...(await this.scansOf(parcelRef)));
    return events;
  }

  private async scansOf(parcelRef: string): Promise<CarrierEvent[]> {
    try {
      const { scans } = await this.rpc.call({
        operation: 'fetch_tracking',
        method: 'parcels.track',
        params: { parcelRef },
        result: trackResult,
        canRepeat: true,
      });
      return readEach(scans, kestrelScanSchema, `a scan of ${parcelRef}`).map(toCarrierEvent);
    } catch (error) {
      if (error instanceof CarrierRejected && error.code === UNKNOWN_PARCEL) return [];
      throw error;
    }
  }

  private findParcel(reference: string) {
    return this.rpc.call({
      operation: 'find_label',
      method: 'parcels.find',
      params: { clientRef: reference },
      result: parcelResult.nullable(),
      canRepeat: true,
    });
  }

  private createParcel(request: LabelRequest) {
    return this.rpc.call({
      operation: 'create_label',
      method: 'parcels.create',
      params: {
        ...toParams(request),
        product: request.service,
        clientRef: request.reference,
      },
      result: parcelResult,
      canRepeat: false,
    });
  }
}

const toLabel = ({ parcelRef }: z.infer<typeof parcelResult>): CreatedLabel => ({
  trackingNumber: parcelRef,
  status: 'ready',
  labelUrl: null,
});
