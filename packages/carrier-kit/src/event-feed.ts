import type { Counters } from './counters';
import type { FailureSettings } from './failures';
import type { ParcelEvent } from './parcels';
import type { RandomStreams } from './random';

export interface Delivery {
  /** The event was held back and comes after a newer one. */
  late: boolean;
  /** 2 for the repeat of an event that is sent twice. */
  copy: 1 | 2;
}

export interface FeedOptions {
  settings: () => FailureSettings;
  random: RandomStreams;
  counters: Counters;
  /** How long an event waits when no newer one comes along. */
  holdMs: number;
  deliver: (event: ParcelEvent, delivery: Delivery) => void;
}

interface Held {
  event: ParcelEvent;
  copies: 1 | 2;
  timer: NodeJS.Timeout;
}

/** Between what happens to a parcel and what the outside hears: repeats events and swaps them. */
export class EventFeed {
  /** At most one event per parcel. */
  private readonly held = new Map<string, Held>();

  constructor(private readonly options: FeedOptions) {}

  add(event: ParcelEvent): void {
    const { counters, random, holdMs } = this.options;
    const { duplicateEventRate, outOfOrderRate } = this.options.settings();
    // Always two draws, so that changing one rate leaves the other in place.
    const events = random.stream('events');
    const copies = events.chance(duplicateEventRate) ? 2 : 1;
    const hold = events.chance(outOfOrderRate);

    counters.events += 1;
    if (copies === 2) counters.eventsSentTwice += 1;
    if (hold && !this.held.has(event.trackingNumber)) {
      counters.eventsHeldBack += 1;
      const timer = setTimeout(() => this.release(event.trackingNumber), holdMs);
      timer.unref();
      this.held.set(event.trackingNumber, { event, copies, timer });
      return;
    }
    this.deliver(event, copies, false);
    this.release(event.trackingNumber);
  }

  /** Lets go of everything that is held back. */
  releaseAll(): void {
    for (const trackingNumber of [...this.held.keys()]) this.release(trackingNumber);
  }

  clear(): void {
    for (const { timer } of this.held.values()) clearTimeout(timer);
    this.held.clear();
  }

  private release(trackingNumber: string): void {
    const held = this.held.get(trackingNumber);
    if (!held) return;
    clearTimeout(held.timer);
    this.held.delete(trackingNumber);
    this.deliver(held.event, held.copies, true);
  }

  private deliver(event: ParcelEvent, copies: 1 | 2, late: boolean): void {
    this.options.deliver(event, { late, copy: 1 });
    if (copies === 2) this.options.deliver(event, { late, copy: 2 });
  }
}
