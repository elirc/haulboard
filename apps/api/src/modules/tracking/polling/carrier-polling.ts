import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { JobQueue, type Job, type JobProcessor } from '../../../platform/jobs/job-queue';
import { ProcessorRegistry } from '../../../platform/jobs/processor-registry';
import { PrismaService } from '../../../platform/prisma/prisma.service';
import type { CarrierAdapter } from '../../carriers/carrier-adapter';
import { CarrierError } from '../../carriers/carrier-errors';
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
  pauses: number;
}

/** `polledAt` is null when we never asked about this leg. */
type LegToPoll = LegUnderWay & { polledAt: Date | null };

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
        : { startedAt: new Date().toISOString(), pauses: 0 };
    const adapter = this.carriers.adapterFor(CARRIER_ID);
    if (!adapter) throw new Error(`There is no adapter for ${CARRIER_ID}`);

    const problems: string[] = [];
    for (const group of inGroups(await this.legsToPoll(new Date(round.startedAt)))) {
      try {
        problems.push(...(await this.poll(adapter, group)));
      } catch (error) {
        // The other groups would fail in the same way, and keep the carrier busy.
        if (error instanceof CarrierError && error.temporary) {
          await this.pause(round, error);
          break;
        }
        problems.push(messageOf(error));
      }
    }
    // The other legs are done by now. The job still fails, so that somebody notices.
    if (problems.length > 0) {
      throw new Error(`${problems.length} not polled, such as ${problems[0]}`);
    }
  }

  /** The ones that this round has not asked about yet. Who has waited longest comes first. */
  private async legsToPoll(startedAt: Date): Promise<LegToPoll[]> {
    const legs = await this.legs.findUnderWay(CARRIER_ID);
    const polls = await this.prisma.client.trackingPoll.findMany();
    const polledAt = new Map(polls.map((poll) => [poll.legId, poll.polledAt]));
    return legs
      .map((leg) => ({ ...leg, polledAt: polledAt.get(leg.legId) ?? null }))
      .filter((leg) => !leg.polledAt || leg.polledAt < startedAt)
      .sort((a, b) => (a.polledAt?.getTime() ?? 0) - (b.polledAt?.getTime() ?? 0));
  }

  /** Returns what went wrong with single legs. We ask about those again from the same time. */
  private async poll(adapter: CarrierAdapter, group: LegToPoll[]): Promise<string[]> {
    // Before the call, so that nothing falls between two polls.
    const polledAt = new Date();
    const longestAgo = group[0]?.polledAt;
    const since = longestAgo ? new Date(longestAgo.getTime() - OVERLAP_MS) : undefined;
    const numbers = group.map(({ trackingNumber }) => trackingNumber);
    const events = await adapter.fetchTracking(numbers, since);

    const done: string[] = [];
    const problems: string[] = [];
    for (const leg of group) {
      const ofLeg = events.filter(({ trackingNumber }) => trackingNumber === leg.trackingNumber);
      try {
        if (ofLeg.length > 0) await this.events.applyTidewaterEvents(leg, ofLeg, polledAt);
        done.push(leg.legId);
      } catch (error) {
        problems.push(`${leg.trackingNumber}: ${messageOf(error)}`);
      }
    }
    await this.prisma.client.$executeRaw`
      INSERT INTO tracking_polls (leg_id, polled_at)
      SELECT unnest(${done}::uuid[]), ${polledAt.toISOString()}::timestamptz
      ON CONFLICT (leg_id) DO UPDATE SET polled_at = EXCLUDED.polled_at`;
    return problems;
  }

  /** Without a time from the carrier, or with a long one, the next scheduled round is soon enough. */
  private async pause({ startedAt, pauses }: Round, error: CarrierError): Promise<void> {
    const { message, retryAfterMs } = error;
    this.logger.warn({ message: 'Stopped polling for now', carrierId: CARRIER_ID, error: message });
    if (retryAfterMs === null) return;
    const delayMs = Math.max(retryAfterMs, MIN_PAUSE_MS) * 2 ** pauses;
    if (delayMs >= this.everyMs) return;
    const round: Round = { startedAt, pauses: pauses + 1 };
    await this.jobs.add(this.queue, 'resume', round, { delayMs });
  }
}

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
