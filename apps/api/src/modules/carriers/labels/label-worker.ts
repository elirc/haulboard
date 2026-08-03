import type { CarrierLabel, Prisma } from '@haulboard/db';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { systemContext } from '../../../platform/auth/auth-context';
import { runWithCorrelation } from '../../../platform/http/correlation';
import {
  JobQueue,
  UnrecoverableJobError,
  type Job,
  type JobProcessor,
} from '../../../platform/jobs/job-queue';
import { ProcessorRegistry } from '../../../platform/jobs/processor-registry';
import { OutboxService } from '../../../platform/outbox/outbox.service';
import { PrismaService, type Tx } from '../../../platform/prisma/prisma.service';
import { LegsService, type LegToShip } from '../../shipments/legs.service';
import { ShipmentStatusService } from '../../shipments/shipment-status.service';
import type { CarrierAdapter, CreatedLabel, LabelFile } from '../carrier-adapter';
import { CarrierError } from '../carrier-errors';
import { CarriersService } from '../carriers.service';
import { LABEL_QUEUE, LABEL_TRIES, type LabelJob } from './label-jobs';

/** Longer than all calls to a carrier in one job together. */
const CLAIM_MS = 3 * 60 * 1000;

/** Pronghorn knows a reference for 24 hours. Then the same call would buy a second label. */
const REFERENCE_SAFE_MS = 20 * 60 * 60 * 1000;

/** From 5 seconds up to 5 minutes. All checks together take about 25 minutes. */
const MAX_CHECKS = 10;
const checkDelay = (checks: number): number => Math.min(5_000 * 2 ** checks, 5 * 60 * 1000);

/** The customer reads this. What the carrier said is in `last_error`, for our staff. */
const NO_LABEL = 'We could not get a shipping label from the carrier. Our team is looking into it';

type Label = Pick<CarrierLabel, 'status' | 'askedAt' | 'labelUrl'>;
type Operation = 'buy' | 'void';

/**
 * Buys, fetches and voids labels. Every job does whatever the leg needs right now: a label
 * when it is on its way, and none when it was cancelled or replaced. So a job can run
 * twice, too late, or after a crash.
 *
 * No carrier call runs inside a transaction. What we know is saved before the next call.
 */
@Injectable()
export class LabelWorker implements JobProcessor<LabelJob>, OnModuleInit {
  readonly queue = LABEL_QUEUE;
  private readonly logger = new Logger('Labels');

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobQueue,
    private readonly processors: ProcessorRegistry,
    private readonly outbox: OutboxService,
    private readonly carriers: CarriersService,
    private readonly legs: LegsService,
    private readonly status: ShipmentStatusService,
  ) {}

  onModuleInit(): void {
    this.processors.register(this);
  }

  async handle({ data, attempt, maxAttempts }: Job<LabelJob>): Promise<void> {
    const work = () => this.withClaim(data, attempt >= maxAttempts);
    return data.correlationId ? runWithCorrelation(data.correlationId, work) : work();
  }

  /**
   * One worker at a time for each label. Without this, a slow `createLabel` could reach
   * Kestrel after the void of the same leg, and buy a label that nobody voids again. The
   * claim ends by itself, in case the worker stopped.
   */
  private async withClaim(job: LabelJob, isLastTry: boolean): Promise<void> {
    const { legId } = job;
    const now = new Date();
    const claimedUntil = new Date(now.getTime() + CLAIM_MS);
    const { count } = await this.prisma.client.carrierLabel.updateMany({
      where: { legId, OR: [{ claimedUntil: null }, { claimedUntil: { lt: now } }] },
      data: { claimedUntil },
    });
    // The queue brings us back in a while.
    if (count === 0) throw new Error(`Another job is working on the label of leg ${legId}`);
    try {
      await this.work(job, isLastTry);
    } finally {
      // Only our own claim. If it ran out, somebody else has one now.
      await this.prisma.client.carrierLabel.updateMany({
        where: { legId, claimedUntil },
        data: { claimedUntil: null },
      });
    }
  }

  private async work(job: LabelJob, isLastTry: boolean): Promise<void> {
    const label = await this.prisma.client.carrierLabel.findUniqueOrThrow({
      where: { legId: job.legId },
      select: { status: true, askedAt: true, labelUrl: true },
    });
    // Read here, right before the calls, because the leg can change while the job waits.
    const leg = await this.legs.toShip(job.legId);
    const operation: Operation = leg.status === 'cancelled' ? 'void' : 'buy';
    try {
      if (operation === 'buy') await this.buyLabel(job, leg, label);
      else await this.voidLabel(leg, label);
    } catch (error) {
      const { message } = error as Error;
      const isCarrier = error instanceof CarrierError;
      const isHopeless = isCarrier ? !error.temporary : error instanceof UnrecoverableJobError;
      if (!isHopeless && !isLastTry) {
        await this.update(leg.id, { lastError: message });
        throw error;
      }
      await this.giveUp(leg, operation, message);
      // A carrier that says no is daily business. Anything else should show as a failed job.
      if (!isCarrier) throw error;
    }
  }

  private async buyLabel(job: LabelJob, leg: LegToShip, label: Label): Promise<void> {
    if (label.status !== 'requested' && label.status !== 'pending') return;

    let { trackingNumber } = leg;
    let { labelUrl } = label;
    if (trackingNumber === null) {
      const created = await this.book(leg, label);
      ({ trackingNumber, labelUrl } = created);
      if (created.status === 'pending') return this.checkLater(job);
    }
    const file = await this.adapterOf(leg).fetchLabel({ trackingNumber, labelUrl });
    if (file.status === 'pending') return this.checkLater(job);
    await this.saveDocument(leg, trackingNumber, file);
  }

  private async voidLabel(leg: LegToShip, label: Label): Promise<void> {
    if (label.status === 'voided' || label.status === 'void_failed') return;

    let { trackingNumber } = leg;
    if (trackingNumber === null && label.askedAt) {
      // We asked for a label and never got the answer. Asking again tells us the number.
      ({ trackingNumber } = await this.book(leg, label));
    }
    if (trackingNumber !== null) await this.adapterOf(leg).voidLabel(trackingNumber);
    // Nobody should print it any more.
    await this.update(leg.id, { status: 'voided', content: null, lastError: null });
  }

  /**
   * Books the leg with its carrier and saves the tracking number before anything else. The
   * reference of a leg never changes, so after a lost answer the same call is safe.
   */
  private async book(leg: LegToShip, { askedAt }: Label): Promise<CreatedLabel> {
    const { carrierService: service, reference, parcels } = leg;
    if (!service) throw new UnrecoverableJobError(`${reference} has no carrier service`);
    if (askedAt && askedAt.getTime() < Date.now() - REFERENCE_SAFE_MS) {
      throw new UnrecoverableJobError(
        `${leg.carrierId} may have a booking for ${reference}, and it is too late to ask again`,
      );
    }

    await this.update(leg.id, { askedAt: askedAt ?? new Date() });
    let created: CreatedLabel;
    try {
      const request = { from: leg.origin, to: leg.destination, parcels, service, reference };
      created = await this.adapterOf(leg).createLabel(request);
    } catch (error) {
      const didNothing = error instanceof CarrierError && !error.mayHaveWorked;
      // An earlier try can still have worked, and then we have to remember that.
      if (didNothing && !askedAt) await this.update(leg.id, { askedAt: null });
      throw error;
    }

    const { trackingNumber, labelUrl } = created;
    await this.prisma.transaction(async (tx) => {
      await this.update(leg.id, { status: 'pending', labelUrl, askedAt: null }, tx);
      await this.legs.setTrackingNumber(tx, leg.id, trackingNumber);
    });
    return created;
  }

  /** A new job and not a loop, so that a slow carrier does not keep a worker busy. */
  private async checkLater(job: LabelJob): Promise<void> {
    const { legId, checks } = job;
    if (checks >= MAX_CHECKS) {
      throw new UnrecoverableJobError(`The carrier has no document after ${checks} checks`);
    }
    const next: LabelJob = { ...job, checks: checks + 1 };
    const jobId = `check-${legId}-${next.checks}`;
    const options = { ...LABEL_TRIES, jobId, delayMs: checkDelay(checks) };
    await this.jobs.add(LABEL_QUEUE, 'label', next, options);
  }

  private async saveDocument(
    leg: LegToShip,
    trackingNumber: string,
    { contentType, content }: Extract<LabelFile, { status: 'ready' }>,
  ): Promise<void> {
    const { id: legId, shipmentId, customerId } = leg;
    const document = { contentType, content: Uint8Array.from(content) };
    await this.prisma.transaction(async (tx) => {
      await this.update(legId, { status: 'ready', ...document, lastError: null }, tx);
      await this.outbox.publish(tx, {
        type: 'label.ready',
        aggregate: { type: 'shipment', id: shipmentId },
        customerId,
        occurredAt: new Date(),
        payload: { shipmentId, legId, trackingNumber },
      });
    });
  }

  /** A dispatcher takes over: with new legs, or by calling the carrier about the old one. */
  private async giveUp(leg: LegToShip, operation: Operation, reason: string): Promise<void> {
    const { id: legId, shipmentId, customerId, reference } = leg;
    this.logger.error(`Could not ${operation} the label of ${reference}: ${reason}`);
    const now = new Date();
    await this.prisma.transaction(async (tx) => {
      const status = operation === 'buy' ? 'buy_failed' : 'void_failed';
      await this.update(legId, { status, lastError: reason }, tx);
      await this.outbox.publish(tx, {
        type: 'label.failed',
        aggregate: { type: 'shipment', id: shipmentId },
        customerId,
        occurredAt: now,
        payload: { shipmentId, legId, operation, reason },
      });
      if (operation === 'void') return;
      await this.status.recordLegStatus(tx, systemContext('labels'), {
        legId,
        status: 'exception',
        source: 'system',
        occurredAt: now,
        reason: NO_LABEL,
      });
    });
  }

  private async update(
    legId: string,
    data: Prisma.CarrierLabelUpdateInput,
    tx: Tx = this.prisma.client,
  ): Promise<void> {
    await tx.carrierLabel.update({ where: { legId }, data, select: { legId: true } });
  }

  private adapterOf({ carrierId }: LegToShip): CarrierAdapter {
    const adapter = this.carriers.adapterFor(carrierId);
    if (!adapter) throw new UnrecoverableJobError(`${carrierId} makes no labels`);
    return adapter;
  }
}
