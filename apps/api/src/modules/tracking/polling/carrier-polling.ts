import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { JobQueue, type Job, type JobProcessor } from '../../../platform/jobs/job-queue';
import { ProcessorRegistry } from '../../../platform/jobs/processor-registry';
import { PrismaService } from '../../../platform/prisma/prisma.service';
import type { CarrierAdapter } from '../../carriers/carrier-adapter';
import { CarrierError, CarrierRateLimited } from '../../carriers/carrier-errors';
import { CarriersService } from '../../carriers/carriers.service';
import { LegDirectoryService, type LegUnderWay } from '../../shipments/leg-directory.service';
import { TidewaterEventsService } from './tidewater-events.service';

/** The only carrier that sends no webhooks. */
const CARRIER_ID = 'tidewater';

/** What fits in one request, so every group is one call. */
const GROUP_SIZE = 50;

/**
 * Asked for again every time, because our clock and Tidewater's can differ by a few minutes.
 * The events that we have already count once.
 */
const OVERLAP_MS = 15 * 60 * 1000;

/** Tidewater wants to be left alone for a full minute. After that we double the wait. */
const MIN_PAUSE_MS = 60 * 1000;

/** One pass over all legs. After a pause, a new job goes on with it. */
interface Round {
  startedAt: string;
  /** Since the last group that worked. */
  pauses: number;
  /** Legs that went wrong. They wait for the next round, so that the others get their turn. */
  failed: string[];
}

/** `polledAt` is null when we never asked about this leg. */
type LegToPoll = LegUnderWay & { polledAt: Date | null };

interface Failure {
  leg: LegToPoll;
  error: unknown;
}

/**
 * Asks Tidewater every five minutes what happened to the goods that are on their way.
 *
 * `tracking_polls` says for each leg when we last asked, and is written after the events are
 * saved. So a job that stops halfway loses nothing, and the next one begins with the legs that
 * have waited longest. One time for all legs would not do: the events of a leg can be older
 * than its tracking number here, when the job that saves the number is late.
 */
@Injectable()
export class CarrierPolling implements JobProcessor, OnModuleInit {
  readonly queue = 'carrier-polling';
  readonly concurrency = 1;
  readonly everyMs = 5 * 60 * 1000;
  private readonly logger = new Logger('CarrierPolling');

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobQueue,
    private readonly processors: ProcessorRegistry,
    private readonly carriers: CarriersService,
    private readonly legs: LegDirectoryService,
    private readonly events: TidewaterEventsService,
  ) {}

  onModuleInit(): void {
    this.processors.register(this);
  }

  async handle(job: Job): Promise<void> {
    const round: Round =
      job.name === 'resume'
        ? (job.data as Round)
        : { startedAt: new Date().toISOString(), pauses: 0, failed: [] };
    const adapter = this.carriers.adapterFor(CARRIER_ID);
    if (!adapter) throw new Error(`There is no adapter for ${CARRIER_ID}`);

    const { startedAt } = round;
    let { pauses } = round;
    const failed = [...round.failed];
    const failures: Failure[] = [];
    for (const group of inGroups(await this.legsToPoll(round))) {
      try {
        const ofGroup = await this.poll(adapter, group);
        failures.push(...ofGroup);
        failed.push(...ofGroup.map(({ leg }) => leg.legId));
        pauses = 0;
      } catch (error) {
        // Being asked to slow down is part of the work. Nobody has to look into it.
        if (!(error instanceof CarrierRateLimited)) {
          failures.push(...group.map((leg) => ({ leg, error })));
        }
        if (mustWait(error)) {
          await this.pause({ startedAt, pauses, failed }, error);
          break;
        }
        failed.push(...group.map(({ legId }) => legId));
      }
    }
    // The other legs are done by now. The job still fails, so that somebody notices.
    const [first] = failures;
    if (first) {
      const example = `${first.leg.trackingNumber}: ${messageOf(first.error)}`;
      throw new Error(`${failures.length} not polled, such as ${example}`);
    }
  }

  /** The ones that this round has not asked about yet. Who has waited longest comes first. */
  private async legsToPoll({ startedAt, failed }: Round): Promise<LegToPoll[]> {
    const start = new Date(startedAt);
    const skipped = new Set(failed);
    const legs = await this.legs.findUnderWay(CARRIER_ID);
    const polls = await this.prisma.client.trackingPoll.findMany();
    const polledAt = new Map(polls.map((poll) => [poll.legId, poll.polledAt]));
    return legs
      .map((leg) => ({ ...leg, polledAt: polledAt.get(leg.legId) ?? null }))
      .filter(({ legId, polledAt }) => !skipped.has(legId) && (!polledAt || polledAt < start))
      .sort((a, b) => (a.polledAt?.getTime() ?? 0) - (b.polledAt?.getTime() ?? 0));
  }

  /** Returns what went wrong with single legs. We ask about those again from the same time. */
  private async poll(adapter: CarrierAdapter, group: LegToPoll[]): Promise<Failure[]> {
    // Before the call, so that nothing falls between two polls.
    const polledAt = new Date();
    const longestAgo = group[0]?.polledAt;
    const since = longestAgo ? new Date(longestAgo.getTime() - OVERLAP_MS) : undefined;
    const numbers = group.map(({ trackingNumber }) => trackingNumber);
    const events = await adapter.fetchTracking(numbers, since);

    const done: string[] = [];
    const failures: Failure[] = [];
    for (const leg of group) {
      const ofLeg = events.filter(({ trackingNumber }) => trackingNumber === leg.trackingNumber);
      try {
        if (ofLeg.length > 0) await this.events.applyTidewaterEvents(leg, ofLeg, polledAt);
        done.push(leg.legId);
      } catch (error) {
        failures.push({ leg, error });
      }
    }
    await this.prisma.client.$executeRaw`
      INSERT INTO tracking_polls (leg_id, polled_at)
      SELECT unnest(${done}::uuid[]), ${polledAt.toISOString()}::timestamptz
      ON CONFLICT (leg_id) DO UPDATE SET polled_at = EXCLUDED.polled_at`;
    return failures;
  }

  /** Goes on with the round later, unless the next one starts before that. */
  private async pause(round: Round, error: CarrierError): Promise<void> {
    const { message, retryAfterMs } = error;
    this.logger.warn({ message: 'Stopped polling for now', carrierId: CARRIER_ID, error: message });
    if (retryAfterMs === null) return;
    const delayMs = Math.max(retryAfterMs, MIN_PAUSE_MS) * 2 ** round.pauses;
    if (Date.now() + delayMs >= Date.parse(round.startedAt) + this.everyMs) return;
    const rest: Round = { ...round, pauses: round.pauses + 1 };
    await this.jobs.add(this.queue, 'resume', rest, { delayMs });
  }
}

/**
 * With any other error, the next group can still work. After one of these, no call helps for
 * now: we ask too much, our login is refused, or our client has stopped calling a carrier
 * that keeps failing.
 */
const mustWait = (error: unknown): error is CarrierError =>
  error instanceof CarrierRateLimited ||
  (error instanceof CarrierError && error.retryAfterMs !== null);

/** Legs that we never asked about are on their own, because we need all of their events. */
function inGroups(legs: LegToPoll[]): LegToPoll[][] {
  const groups: LegToPoll[][] = [];
  for (const some of [legs.filter((leg) => !leg.polledAt), legs.filter((leg) => leg.polledAt)]) {
    for (let start = 0; start < some.length; start += GROUP_SIZE) {
      groups.push(some.slice(start, start + GROUP_SIZE));
    }
  }
  return groups;
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
