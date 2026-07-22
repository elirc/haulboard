import type { Address, ParcelInput, ServiceLevel, ShipmentStatus } from '@haulboard/contracts';

/** What carriers want to know about an address. A whole `Address` fits. */
export type CarrierAddress = Pick<Address, 'postalCode' | 'country'>;

export interface RateRequest {
  from: CarrierAddress;
  to: CarrierAddress;
  parcels: ParcelInput[];
}

export interface CarrierRate {
  /** The carrier's name for the service. Pass it back to `createLabel` as it is. */
  service: string;
  /** What we sell this service as. Our price depends on it. */
  serviceLevel: ServiceLevel;
  /** What the carrier charges us, before our margin. */
  amountCents: number;
  currency: string;
  transitHours: number;
}

export interface LabelRequest extends RateRequest {
  service: string;
  /**
   * The reference of the leg. It is what makes a repeated call safe, so use it for one
   * label only. A replacement for a voided label is a new leg with a new reference.
   */
  reference: string;
}

/** Save this before asking for the label. */
export interface CreatedLabel {
  trackingNumber: string;
  status: 'ready' | 'pending';
  /** Where the label is, for carriers that say so when we book. */
  labelUrl: string | null;
}

export type LabelFile =
  { status: 'pending' } | { status: 'ready'; contentType: string; content: Buffer };

export interface CarrierEvent {
  /** Stays the same when the carrier sends the event again. Unique within the carrier. */
  key: string;
  trackingNumber: string;
  /** The carrier's own code, kept for support questions. */
  code: string;
  /** Null when the event changes nothing for us, or when we do not know the code. */
  status: ShipmentStatus | null;
  /** One sentence that a customer can read. */
  description: string | null;
  city: string | null;
  region: string | null;
  occurredAt: Date;
}

/**
 * One outside carrier. Every method throws a `CarrierError` when the carrier fails, and
 * has already repeated what is safe to repeat. Do not call one inside a transaction: it
 * can take seconds, and the transaction would keep its locks that long.
 */
export interface CarrierAdapter {
  readonly carrierId: string;

  /**
   * An empty list means that the carrier does not serve this route. Services that we have
   * no service level for are left out, because we could not price them.
   */
  getRates(request: RateRequest): Promise<CarrierRate[]>;

  /**
   * Buys a label. Calling again with the same request returns the first label, so a job
   * may repeat it. There are two limits. Pronghorn forgets references after 24 hours, so
   * repeat it on the same day. And Kestrel forgets them after a void: it would sell us a
   * second label for a leg that nobody needs any more. So read the state of the leg right
   * before this call, and not when the job was queued.
   */
  createLabel(request: LabelRequest): Promise<CreatedLabel>;

  /** The document to print. When it is pending, ask again after a few seconds. */
  fetchLabel(label: Pick<CreatedLabel, 'trackingNumber' | 'labelUrl'>): Promise<LabelFile>;

  /** Rejected once the carrier has the parcel. Voiding twice is fine. */
  voidLabel(trackingNumber: string): Promise<void>;

  /**
   * Events of these parcels, in no particular order. A number that the carrier does not
   * know has none. `since` saves work where the carrier supports it. Older events can
   * still come back, so tell them apart by `key`.
   *
   * It is all or nothing: when one call fails, the events that came before are lost too.
   * So ask for a few parcels at a time, and save their events before the next ones.
   */
  fetchTracking(trackingNumbers: string[], since?: Date): Promise<CarrierEvent[]>;
}
