import { randomInt } from 'node:crypto';
import { ControlError } from './errors';
import { depotStep, walk, type Journey, type Position } from './journey';
import type { Place } from './places';

export interface ParcelEvent {
  /** Random, so that it stays unique when the carrier restarts. */
  id: number;
  trackingNumber: string;
  /** 1 for the event at booking, then one higher for each event of this parcel. */
  sequence: number;
  /** The carrier's own status or code. */
  status: string;
  /** Whole seconds. No two events of a parcel share a time. */
  occurredAt: Date;
  place: Place;
}

export interface NewParcel<Details> {
  trackingNumber: string;
  /** What the caller calls it. */
  reference: string;
  origin: Place;
  destination: Place;
  /** Whatever else this carrier keeps. */
  details: Details;
}

export interface Parcel<Details> extends NewParcel<Details> {
  createdAt: Date;
  cancelled: boolean;
  position: Position;
  /** What happened, oldest first. */
  events: ParcelEvent[];
}

/** Every parcel this carrier knows, in memory. */
export class ParcelStore<Details> {
  private readonly parcels = new Map<string, Parcel<Details>>();

  constructor(
    private readonly journey: Journey,
    private readonly now: () => Date,
    private readonly onEvent: (event: ParcelEvent) => void,
  ) {}

  create(input: NewParcel<Details>): Parcel<Details> {
    const createdAt = this.now();
    const position = { step: 0, status: this.journey.steps[0] ?? '' };
    const parcel: Parcel<Details> = {
      ...input,
      createdAt,
      cancelled: false,
      position,
      events: [],
    };
    this.parcels.set(parcel.trackingNumber, parcel);
    this.record(parcel, position, createdAt);
    return parcel;
  }

  find(trackingNumber: string): Parcel<Details> | undefined {
    return this.parcels.get(trackingNumber);
  }

  /** Oldest first. */
  all(): Parcel<Details>[] {
    return [...this.parcels.values()];
  }

  /** Moves a parcel through every step up to `to`. */
  advance(trackingNumber: string, to: string): ParcelEvent[] {
    const parcel = this.find(trackingNumber);
    if (!parcel) throw new ControlError(404, `No parcel ${trackingNumber}`);
    if (parcel.cancelled) throw new ControlError(409, `${trackingNumber} is cancelled`);

    const path = walk(this.journey, parcel.position, to);
    const last = parcel.events.at(-1)?.occurredAt ?? parcel.createdAt;
    // Spread the steps over the time since the last event, so that the last one happens now.
    // A parcel that is rushed gets one second per step and ends slightly in the future.
    const gap = Math.max(1000, (this.now().getTime() - last.getTime()) / path.length);
    return path.map((position, index) =>
      this.record(parcel, position, new Date(last.getTime() + gap * (index + 1))),
    );
  }

  /** False when the carrier already has the goods. Cancelling twice is fine. */
  cancel(parcel: Parcel<Details>): boolean {
    if (parcel.position.step > 0) return false;
    parcel.cancelled = true;
    return true;
  }

  clear(): void {
    this.parcels.clear();
  }

  private record(parcel: Parcel<Details>, position: Position, at: Date): ParcelEvent {
    const event: ParcelEvent = {
      id: randomInt(1, 2 ** 48 - 1),
      trackingNumber: parcel.trackingNumber,
      sequence: parcel.events.length + 1,
      status: position.status,
      occurredAt: new Date(Math.floor(at.getTime() / 1000) * 1000),
      place: position.step < depotStep(this.journey) ? parcel.origin : parcel.destination,
    };
    parcel.position = position;
    parcel.events.push(event);
    this.onEvent(event);
    return event;
  }
}
