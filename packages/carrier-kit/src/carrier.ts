import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { answerControl } from './control';
import { newCounters, type Counters } from './counters';
import { Refusal } from './errors';
import { EventFeed, type Delivery } from './event-feed';
import {
  changeSettings,
  decideFate,
  NO_FAILURES,
  type FailureSettings,
  type Fate,
} from './failures';
import { json, readRequest, writeAnswer, type CarrierAnswer, type CarrierRequest } from './http';
import type { Journey } from './journey';
import { ParcelStore, type ParcelEvent } from './parcels';
import { RandomStreams } from './random';
import { RateLimiter } from './rate-limiter';
import { WebhookQueue, type WebhookFormat, type WebhookOptions } from './webhooks';

/** What the kit offers to a carrier. */
export interface CarrierTools<Details> {
  now: () => Date;
  random: RandomStreams;
  parcels: ParcelStore<Details>;
}

/** What makes one carrier different from the others. */
export interface CarrierWire {
  /** Answers one call. May throw a `Refusal`. */
  answer(request: CarrierRequest): CarrierAnswer;
  /** How "something broke on our side" looks at this carrier. */
  serverError(request: CarrierRequest): CarrierAnswer;
  /** How "slow down" looks at this carrier. */
  rateLimited(request: CarrierRequest, retryAfterMs: number): CarrierAnswer;
  /** False for calls outside the common rate limit. By default all calls count. */
  countsTowardsLimit?(request: CarrierRequest): boolean;
  /** For carriers that send webhooks. */
  webhook?: WebhookFormat;
  /** For carriers that wait to be asked. */
  publish?(event: ParcelEvent, delivery: Delivery): void;
  /** Forgets whatever the carrier keeps outside the parcel store. */
  reset?(): void;
}

export interface CarrierOptions {
  /** 0, the default, takes any free port. */
  port?: number;
  /** Only this machine by default. */
  host?: string;
  failures?: Partial<FailureSettings>;
  webhooks?: WebhookOptions;
  /** The carrier's clock. Tests can move it. Latency and retries use real time. */
  now?: () => Date;
  /** How long an event is held back when no newer one follows. 5 seconds by default. */
  holdMs?: number;
  log?: (message: string, details: object) => void;
}

export interface CarrierState {
  carrier: string;
  failures: FailureSettings;
  counters: Counters;
  parcels: { trackingNumber: string; reference: string; status: string; cancelled: boolean }[];
}

/** The same actions as `/__control/*`, for tests that run the carrier in their own process. */
export interface CarrierControl {
  state(): CarrierState;
  /** Changes some settings. Giving a seed starts the random numbers again. */
  setFailures(change: Partial<FailureSettings>): FailureSettings;
  /** `to` is one of the carrier's own statuses. Returns the events this caused. */
  advance(trackingNumber: string, to: string): ParcelEvent[];
  reset(): void;
  /** Sends what is held back, then waits until every webhook is delivered or given up. */
  flush(): Promise<void>;
  /** Changes where webhooks go, for an API that starts after the carrier. */
  sendWebhooksTo(url: string | undefined): void;
}

export interface RunningCarrier {
  /** For example `http://127.0.0.1:53211`. */
  url: string;
  control: CarrierControl;
  close(): Promise<void>;
}

class Carrier<Details> implements CarrierControl {
  private readonly now: () => Date;
  private readonly log: (message: string, details: object) => void;
  private readonly startSettings: FailureSettings;
  private settings: FailureSettings;
  private readonly counters = newCounters();
  private readonly random: RandomStreams;
  private readonly limiter = new RateLimiter();
  private readonly parcels: ParcelStore<Details>;
  private readonly feed: EventFeed;
  private readonly webhooks: WebhookQueue | undefined;
  private readonly wire: CarrierWire;

  constructor(
    private readonly name: string,
    journey: Journey,
    options: CarrierOptions,
    connect: (tools: CarrierTools<Details>) => CarrierWire,
  ) {
    this.now = options.now ?? (() => new Date());
    this.log = options.log ?? (() => undefined);
    this.startSettings = changeSettings(NO_FAILURES, options.failures);
    this.settings = this.startSettings;
    this.random = new RandomStreams(this.settings.seed);
    this.feed = new EventFeed({
      settings: () => this.settings,
      random: this.random,
      counters: this.counters,
      holdMs: options.holdMs ?? 5_000,
      deliver: (event, delivery) => this.deliver(event, delivery),
    });
    this.parcels = new ParcelStore(journey, this.now, (event) => this.feed.add(event));
    this.wire = connect({ now: this.now, random: this.random, parcels: this.parcels });
    if (this.wire.webhook) {
      this.webhooks = new WebhookQueue(
        this.wire.webhook,
        options.webhooks ?? {},
        this.now,
        this.counters,
        this.log,
      );
    }
  }

  /** One call from outside. Null means that the caller never gets an answer. */
  async call(request: CarrierRequest): Promise<CarrierAnswer | null> {
    this.counters.calls += 1;
    const limiter = (this.wire.countsTowardsLimit?.(request) ?? true) ? this.limiter : null;
    const fate = decideFate(this.settings, this.random, limiter, this.now());
    const answer = this.answerFor(request, fate);
    const { method, path } = request;
    this.log('call', { method, path, fate: fate.kind, status: answer?.status });
    if (answer && this.settings.latencyMs > 0) {
      await sleep(this.settings.latencyMs, undefined, { ref: false });
    }
    return answer;
  }

  state(): CarrierState {
    return {
      carrier: this.name,
      failures: this.settings,
      counters: { ...this.counters },
      parcels: this.parcels.all().map(({ trackingNumber, reference, position, cancelled }) => ({
        trackingNumber,
        reference,
        status: position.status,
        cancelled,
      })),
    };
  }

  setFailures(change: Partial<FailureSettings>): FailureSettings {
    this.settings = changeSettings(this.settings, change);
    if (change.seed !== undefined) this.random.restart(change.seed);
    return this.settings;
  }

  advance(trackingNumber: string, to: string): ParcelEvent[] {
    return this.parcels.advance(trackingNumber, to);
  }

  reset(): void {
    this.settings = this.startSettings;
    this.random.restart(this.settings.seed);
    this.limiter.clear();
    this.feed.clear();
    this.webhooks?.clear();
    this.parcels.clear();
    this.wire.reset?.();
    Object.assign(this.counters, newCounters());
  }

  async flush(): Promise<void> {
    this.feed.releaseAll();
    await this.webhooks?.drain();
  }

  sendWebhooksTo(url: string | undefined): void {
    if (this.webhooks) this.webhooks.url = url;
  }

  private answerFor(request: CarrierRequest, fate: Fate): CarrierAnswer | null {
    switch (fate.kind) {
      case 'rate_limited':
        this.counters.rateLimited += 1;
        return this.wire.rateLimited(request, fate.retryAfterMs);
      case 'server_error':
        this.counters.errors += 1;
        return this.wire.serverError(request);
      case 'silence':
        this.counters.timeouts += 1;
        if (fate.processed) this.process(request);
        return null;
      case 'answered':
        return this.process(request);
    }
  }

  private process(request: CarrierRequest): CarrierAnswer {
    try {
      return this.wire.answer(request);
    } catch (error) {
      if (error instanceof Refusal) return error.answer;
      throw error;
    }
  }

  private deliver(event: ParcelEvent, delivery: Delivery): void {
    this.wire.publish?.(event, delivery);
    // A late event always comes in a later request, a repeat only sometimes.
    const startsBatch =
      delivery.late || (delivery.copy === 2 && this.random.stream('batches').chance(0.5));
    this.webhooks?.add(event, startsBatch);
  }
}

/** Starts a mock carrier over HTTP, with `/health` and `/__control/*` next to its own API. */
export async function startCarrier<Details>(
  name: string,
  journey: Journey,
  options: CarrierOptions,
  connect: (tools: CarrierTools<Details>) => CarrierWire,
): Promise<RunningCarrier> {
  const carrier = new Carrier(name, journey, options, connect);
  const host = options.host ?? '127.0.0.1';

  const server = createServer(async (req, res) => {
    try {
      const request = await readRequest(req);
      let answer: CarrierAnswer | null;
      // These two never fail on purpose.
      if (request.path === '/health') answer = json(200, { status: 'ok' });
      else if (request.path.startsWith('/__control/')) answer = answerControl(carrier, request);
      else answer = await carrier.call(request);
      if (answer) writeAnswer(res, answer);
    } catch (error) {
      if (req.destroyed && !req.complete) return;
      options.log?.('the mock itself failed', { error: String(error) });
      writeAnswer(res, json(500, { error: { message: `Mistake in the mock: ${String(error)}` } }));
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, host, resolve);
  });

  return {
    url: `http://${host}:${(server.address() as AddressInfo).port}`,
    control: carrier,
    async close() {
      carrier.reset();
      carrier.sendWebhooksTo(undefined);
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await closed;
    },
  };
}
