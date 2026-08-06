import { startKestrel } from '@haulboard/carrier-kestrel';
import { startPronghorn } from '@haulboard/carrier-pronghorn';
import { startTidewater } from '@haulboard/carrier-tidewater';
import type { DomainEvent, DomainEventType, ShipmentDetail } from '@haulboard/contracts';
import type { CarrierAdapter } from '../../src/modules/carriers/carrier-adapter';
import {
  CarrierRejected,
  CarrierTimeout,
  CarrierUnavailable,
} from '../../src/modules/carriers/carrier-errors';
import { CarriersService } from '../../src/modules/carriers/carriers.service';
import type { LabelJob } from '../../src/modules/carriers/labels/label-jobs';
import { LabelsConsumer } from '../../src/modules/carriers/labels/labels.consumer';
import { createTestApp, type TestApp, type TestClient } from '../support/app';
import { address, bookedShipment } from '../support/shipments';

const HOUR_MS = 60 * 60 * 1000;

/** From the event to the carrier and back, against the real mocks. */
describe('labels', () => {
  let t: TestApp;
  let pronghorn: Awaited<ReturnType<typeof startPronghorn>>;
  let tidewater: Awaited<ReturnType<typeof startTidewater>>;
  let kestrel: Awaited<ReturnType<typeof startKestrel>>;
  /** Tidewater needs 3 seconds for a document, by this clock. */
  let clock = new Date();
  let customerId: string;
  let customer: TestClient;
  let dispatcher: TestClient;

  beforeAll(async () => {
    pronghorn = await startPronghorn({ holdMs: 0 });
    tidewater = await startTidewater({ holdMs: 0, now: () => clock, labelDelayMs: 3_000 });
    kestrel = await startKestrel({ holdMs: 0 });
    // Read when the application starts, so the mocks have to run first.
    process.env.PRONGHORN_URL = pronghorn.url;
    process.env.TIDEWATER_URL = tidewater.url;
    process.env.KESTREL_URL = kestrel.url;
    t = await createTestApp({ consumers: ['carrier-labels'] });
    ({ id: customerId } = await t.createCustomer());
    customer = await t.as('customer', customerId);
    dispatcher = await t.as('dispatcher');
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    delete process.env.PRONGHORN_URL;
    delete process.env.TIDEWATER_URL;
    delete process.env.KESTREL_URL;
    await t.close();
    await Promise.all([pronghorn.close(), tidewater.close(), kestrel.close()]);
  });

  const book = async (carrierId = 'pronghorn') => {
    const { id, reference, legIds } = await bookedShipment(t, customerId, [carrierId]);
    const legId = legIds[0]!;
    if (carrierId === 'kestrel') {
      // It delivers on the same day only within one city.
      const destination = address('Quillon Books');
      await t.prisma.shipmentLeg.update({ where: { id: legId }, data: { destination } });
    }
    return { id, reference, legId };
  };
  const cancel = (id: string) => customer.post(`/api/shipments/${id}/cancel`).expect(200);
  const load = async (id: string): Promise<ShipmentDetail> =>
    (await customer.get(`/api/shipments/${id}`).expect(200)).body;
  const labelOf = (legId: string) =>
    t.prisma.carrierLabel.findUniqueOrThrow({ where: { legId }, include: { leg: true } });
  const parcelsOf = (reference: string) =>
    [pronghorn, tidewater, kestrel].flatMap(({ control }) =>
      control.state().parcels.filter((parcel) => parcel.reference.startsWith(`${reference}-`)),
    );
  const payloadsOf = async (id: string, type: DomainEventType) => {
    const events = await t.prisma.outboxEvent.findMany({ where: { aggregateId: id, type } });
    return events.map(({ payload }) => payload);
  };
  const adapterOf = (carrierId: string): CarrierAdapter =>
    t.app.get(CarriersService).adapterFor(carrierId)!;
  /** Tells the consumer about a shipment once more, as the relay can do. */
  const tellAgain = (id: string, eventId: string) =>
    t.app.get(LabelsConsumer).handle({
      id: eventId,
      aggregate: { type: 'shipment', id },
      correlationId: null,
    } as DomainEvent);

  describe('buying', () => {
    it('gets one for a booked leg, for the people who have to print it', async () => {
      const { id, reference, legId } = await book();
      const other = await book();
      const url = `/api/shipments/${id}/legs/${legId}/label`;
      await customer.get(url).expect(404);
      await t.settle();

      const [parcel, ...more] = parcelsOf(reference);
      expect(parcel).toMatchObject({ reference: `${reference}-1`, cancelled: false });
      expect(more).toEqual([]);
      const { trackingNumber } = parcel!;
      expect((await load(id)).legs).toMatchObject([{ trackingNumber }]);
      expect(await labelOf(legId)).toMatchObject({
        status: 'ready',
        askedAt: null,
        claimedUntil: null,
      });
      expect(await payloadsOf(id, 'label.ready')).toEqual([
        { shipmentId: id, legId, trackingNumber },
      ]);

      const file = await customer.get(url).responseType('blob').expect(200);
      expect(file.headers).toMatchObject({
        'content-type': 'application/pdf',
        'content-disposition': `inline; filename="${reference}-1.pdf"`,
        'cache-control': 'private, no-store',
      });
      expect((file.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

      const neighbour = await t.as('customer', (await t.createCustomer()).id);
      await neighbour.get(url).expect(404);
      await (await t.as('billing')).get(url).expect(403);
      await customer.get(`/api/shipments/${other.id}/legs/${legId}/label`).expect(404);
    });

    it('buys one label, however often it hears of the booking', async () => {
      const createLabel = jest.spyOn(adapterOf('pronghorn'), 'createLabel');
      const { id, reference } = await book();
      await tellAgain(id, 'early');
      await t.settle();
      await tellAgain(id, 'late');
      await t.settle();
      expect(createLabel).toHaveBeenCalledTimes(1);
      expect(parcelsOf(reference)).toHaveLength(1);
      expect(await payloadsOf(id, 'label.ready')).toHaveLength(1);
    });

    it('gets the same label when the first answer was lost', async () => {
      const adapter = adapterOf('pronghorn');
      const createLabel = adapter.createLabel.bind(adapter);
      const spy = jest.spyOn(adapter, 'createLabel').mockImplementationOnce(async (request) => {
        await createLabel(request);
        throw new CarrierTimeout('pronghorn', 'No answer', { mayHaveWorked: true });
      });
      const { reference, legId } = await book();
      await t.settle();
      expect(spy).toHaveBeenCalledTimes(2);
      expect(parcelsOf(reference)).toHaveLength(1);
      expect(await labelOf(legId)).toMatchObject({
        status: 'ready',
        askedAt: null,
        lastError: null,
      });
    });

    it('raises an exception that a customer can read when the carrier refuses', async () => {
      const refusal = { code: 'INVALID', message: 'Unknown postal code' };
      const createLabel = jest
        .spyOn(adapterOf('pronghorn'), 'createLabel')
        .mockRejectedValue(new CarrierRejected('pronghorn', refusal));
      const { id, legId } = await book();
      await t.settle();

      expect(createLabel).toHaveBeenCalledTimes(1);
      const { status, history } = await load(id);
      expect(status).toBe('exception');
      expect(history.at(-1)).toMatchObject({
        source: 'system',
        reason: 'We could not get a shipping label from the carrier. Our team is looking into it',
      });
      const reason = 'pronghorn refused: Unknown postal code (INVALID)';
      expect(await labelOf(legId)).toMatchObject({
        status: 'buy_failed',
        askedAt: null,
        lastError: reason,
      });
      expect(await payloadsOf(id, 'label.failed')).toEqual([
        { shipmentId: id, legId, operation: 'buy', reason },
      ]);
    });

    it('gives up on a carrier that stays down', async () => {
      const createLabel = jest
        .spyOn(adapterOf('pronghorn'), 'createLabel')
        .mockRejectedValue(new CarrierUnavailable('pronghorn', 'pronghorn answered 503'));
      const { id, legId } = await book();
      await t.settle();
      expect(createLabel).toHaveBeenCalledTimes(8);
      expect((await load(id)).status).toBe('exception');
      expect(await labelOf(legId)).toMatchObject({ status: 'buy_failed', askedAt: null });
    });

    it('does not ask again when the carrier may have forgotten the first time', async () => {
      const createLabel = jest.spyOn(adapterOf('pronghorn'), 'createLabel');
      const { id, legId } = await book();
      const askedAt = new Date(Date.now() - 21 * HOUR_MS);
      await t.prisma.carrierLabel.create({ data: { legId, askedAt } });
      await t.settle({ allowFailures: true });
      expect(createLabel).not.toHaveBeenCalled();
      expect(await labelOf(legId)).toMatchObject({ status: 'buy_failed', askedAt });
      expect((await load(id)).status).toBe('exception');
    });

    it('leaves a label alone while another job works on it', async () => {
      const createLabel = jest.spyOn(adapterOf('pronghorn'), 'createLabel');
      const { id, legId } = await book();
      const claimedUntil = new Date(Date.now() + HOUR_MS);
      await t.prisma.carrierLabel.create({ data: { legId, claimedUntil } });
      await t.settle({ allowFailures: true });
      expect(createLabel).not.toHaveBeenCalled();
      expect(await labelOf(legId)).toMatchObject({ status: 'requested', claimedUntil });

      // The other worker stopped, and its claim has run out.
      await t.prisma.carrierLabel.update({
        where: { legId },
        data: { claimedUntil: new Date(Date.now() - 1) },
      });
      await tellAgain(id, 'after-claim');
      await t.settle();
      expect(await labelOf(legId)).toMatchObject({ status: 'ready', claimedUntil: null });
    });
  });

  describe('waiting for the document', () => {
    const checksOf = (legId: string) =>
      t.jobs.completed.filter(({ queue, data }) => {
        const job = data as LabelJob;
        return queue === 'carrier-labels' && job.legId === legId && job.checks > 0;
      });

    it('saves the tracking number first, and looks again after a while', async () => {
      const adapter = adapterOf('tidewater');
      const fetchLabel = adapter.fetchLabel.bind(adapter);
      let savedNumber: string | null = null;
      jest.spyOn(adapter, 'fetchLabel').mockImplementationOnce(async (label) => {
        savedNumber = (await labelOf(legId)).leg.trackingNumber;
        const file = await fetchLabel(label);
        clock = new Date(clock.getTime() + 5_000);
        return file;
      });
      const { reference, legId } = await book('tidewater');
      await t.settle();

      expect(savedNumber).toBe(parcelsOf(reference)[0]!.trackingNumber);
      expect(checksOf(legId).map(({ options }) => options.delayMs)).toEqual([5_000, 10_000]);
      expect(await labelOf(legId)).toMatchObject({ status: 'ready' });
    });

    it('gives up when it never comes, and still knows the booking', async () => {
      const { id, reference, legId } = await book('tidewater');
      await t.settle({ allowFailures: true });
      expect((await load(id)).status).toBe('exception');
      const { trackingNumber } = parcelsOf(reference)[0]!;
      expect(await labelOf(legId)).toMatchObject({
        status: 'buy_failed',
        leg: { trackingNumber },
      });

      await dispatcher.post(`/api/shipments/${id}/cancel`).expect(200);
      await t.settle();
      expect(parcelsOf(reference)).toMatchObject([{ cancelled: true }]);
      expect((await labelOf(legId)).status).toBe('voided');
    });
  });

  describe('voiding', () => {
    it('voids the label of a cancelled shipment, and nobody can print it any more', async () => {
      const { id, reference, legId } = await book();
      await t.settle();
      await cancel(id);
      await t.settle();
      expect(parcelsOf(reference)).toMatchObject([{ cancelled: true }]);
      expect(await labelOf(legId)).toMatchObject({ status: 'voided', content: null });
      await customer.get(`/api/shipments/${id}/legs/${legId}/label`).expect(404);
    });

    it('buys nothing when the shipment was cancelled first', async () => {
      const createLabel = jest.spyOn(adapterOf('pronghorn'), 'createLabel');
      const { id, legId } = await book();
      await cancel(id);
      await t.settle();
      expect(createLabel).not.toHaveBeenCalled();
      expect((await labelOf(legId)).status).toBe('voided');
    });

    // Kestrel would sell another label after the void, so only the claim protects us there.
    it.each([
      ['pronghorn', 'comes back', false],
      ['pronghorn', 'is lost', true],
      ['kestrel', 'comes back', false],
      ['kestrel', 'is lost', true],
    ])(
      'voids a label that %s sold during the cancellation, when the answer %s',
      async (carrierId, _case, isLost) => {
        const adapter = adapterOf(carrierId);
        const createLabel = adapter.createLabel.bind(adapter);
        const { id, reference, legId } = await book(carrierId);
        jest.spyOn(adapter, 'createLabel').mockImplementationOnce(async (request) => {
          const created = await createLabel(request);
          await cancel(id);
          if (isLost) throw new CarrierTimeout(carrierId, 'No answer', { mayHaveWorked: true });
          return created;
        });
        await t.settle();
        expect(parcelsOf(reference)).toMatchObject([{ cancelled: true }]);
        expect((await labelOf(legId)).status).toBe('voided');
        expect((await load(id)).status).toBe('cancelled');
      },
    );

    it('says so when the carrier has the parcel already', async () => {
      const { id, reference, legId } = await book();
      await t.settle();
      pronghorn.control.advance(parcelsOf(reference)[0]!.trackingNumber, 'COLLECTED');
      await cancel(id);
      await t.settle();
      expect((await labelOf(legId)).status).toBe('void_failed');
      expect(await payloadsOf(id, 'label.failed')).toMatchObject([{ legId, operation: 'void' }]);
      expect((await load(id)).status).toBe('cancelled');
    });

    it('voids the label of a replaced leg and buys one for the new leg', async () => {
      const { id, reference, legId } = await book();
      await t.settle();
      const handOver = {
        name: 'Haulboard Omaha',
        line1: '4 Dock Street',
        city: 'Omaha',
        region: 'NE',
        postalCode: '68102',
      };
      const legs = [
        { carrierId: 'pronghorn', carrierService: 'EXPRESS', handOver },
        { carrierId: 'own_fleet' },
      ];
      await dispatcher.put(`/api/shipments/${id}/legs`, { legs }).expect(200);
      await t.settle();

      const parcels = parcelsOf(reference).sort((a, b) => a.reference.localeCompare(b.reference));
      expect(parcels).toMatchObject([
        { reference: `${reference}-1`, cancelled: true },
        { reference: `${reference}-2`, cancelled: false },
      ]);
      expect((await labelOf(legId)).status).toBe('voided');
      const [first, second] = (await load(id)).legs;
      expect(first!.trackingNumber).toBe(parcels[1]!.trackingNumber);
      expect((await labelOf(first!.id)).status).toBe('ready');
      // Our own fleet needs no label.
      expect(second!.trackingNumber).toBeNull();
      expect(await t.prisma.carrierLabel.count({ where: { legId: second!.id } })).toBe(0);
    });
  });
});
