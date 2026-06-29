import {
  startWebhookReceiver,
  type RunningCarrier,
  type WebhookReceiver,
} from '@haulboard/carrier-kit';
import { createHmac } from 'node:crypto';
import { startPronghorn, type PronghornOptions } from './pronghorn';

const rateRequest = {
  from: { postalCode: '60607', country: 'US' },
  to: { postalCode: '80202', country: 'US' },
  parcels: [{ weightGrams: 2400, lengthMm: 300, widthMm: 200, heightMm: 150 }],
};
const shipment = { ...rateRequest, service: 'GROUND', reference: 'SHP-00012345-1' };

interface Booking {
  trackingNumber: string;
  labelUrl: string;
  service: string;
}

describe('Pronghorn Express', () => {
  let pronghorn: RunningCarrier;
  let now: Date;

  const start = async (options: PronghornOptions = {}) => {
    pronghorn = await startPronghorn({ now: () => now, ...options });
  };
  const call = (method: string, path: string, body?: unknown, headers = {}) =>
    fetch(new URL(path, pronghorn.url), {
      method,
      headers: { 'X-Pronghorn-Key': 'dev-pronghorn-key', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const post = (key: string, body: unknown = shipment) =>
    call('POST', '/v2/shipments', body, { 'Idempotency-Key': key });
  const book = async (key = 'key-1') => (await (await post(key)).json()) as Booking;

  beforeEach(() => {
    now = new Date('2026-07-14T13:00:00Z');
  });
  afterEach(() => pronghorn.close());

  it('quotes the example in the contract', async () => {
    await start();
    const answer = await call('POST', '/v2/rates', rateRequest);
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({
      quotes: [
        { service: 'GROUND', amountCents: 1240, currency: 'USD', transitDays: 4 },
        { service: 'EXPRESS', amountCents: 2890, currency: 'USD', transitDays: 1 },
      ],
    });
  });

  it('refuses a wrong key', async () => {
    await start();
    const answer = await call('POST', '/v2/rates', rateRequest, { 'X-Pronghorn-Key': 'wrong' });
    expect(answer.status).toBe(401);
  });

  it('lists every wrong field', async () => {
    await start();
    const parcel = { ...rateRequest.parcels[0], weightGrams: -1 };
    const answer = await call('POST', '/v2/rates', {
      from: { country: 'US' },
      to: rateRequest.to,
      parcels: [parcel],
    });
    expect(answer.status).toBe(422);
    const { error } = (await answer.json()) as { error: { fields: { field: string }[] } };
    expect(error.fields.map(({ field }) => field)).toEqual([
      'from.postalCode',
      'parcels.0.weightGrams',
    ]);
  });

  describe('booking', () => {
    it('returns a tracking number and a label that can be downloaded', async () => {
      await start();
      const answer = await post('key-1');
      expect(answer.status).toBe(201);
      const booking = (await answer.json()) as Booking;
      expect(booking).toEqual({
        trackingNumber: expect.stringMatching(/^PX\d{9}$/),
        labelUrl: `${pronghorn.url}/labels/${booking.trackingNumber}.pdf`,
        service: 'GROUND',
      });

      const label = await call('GET', booking.labelUrl);
      expect(label.headers.get('Content-Type')).toBe('application/pdf');
      const pdf = await label.text();
      expect(pdf).toMatch(/^%PDF-/);
      expect(pdf).toContain(booking.trackingNumber);
    });

    it('needs an Idempotency-Key', async () => {
      await start();
      const answer = await call('POST', '/v2/shipments', shipment);
      expect(answer.status).toBe(422);
      expect(await answer.json()).toMatchObject({
        error: { fields: [{ field: 'Idempotency-Key' }] },
      });
    });

    it('returns the first answer for a repeated key within 24 hours', async () => {
      await start();
      const first = await book('key-1');
      now = new Date('2026-07-15T12:59:59Z');
      expect(await book('key-1')).toEqual(first);
      expect((await book('key-2')).trackingNumber).not.toBe(first.trackingNumber);

      now = new Date('2026-07-15T13:00:00Z');
      expect((await book('key-1')).trackingNumber).not.toBe(first.trackingNumber);
    });

    it('refuses a repeated key for another shipment', async () => {
      await start();
      const first = await book('key-1');
      const answer = await post('key-1', { ...shipment, reference: 'SHP-00012345-2' });
      expect(answer.status).toBe(409);
      expect(await answer.json()).toEqual({ error: { code: 'KEY_REUSED' } });
      expect(await book('key-1')).toEqual(first);
      expect(pronghorn.control.state().parcels).toHaveLength(1);
    });

    it('does not remember a refused request', async () => {
      await start();
      expect((await post('key-1', { ...shipment, service: 'TELEPORT' })).status).toBe(422);
      expect((await post('key-1')).status).toBe(201);
    });

    it('can be repeated safely after a call that was never answered', async () => {
      await start({ failures: { timeoutRate: 1 } });
      for (let i = 0; i < 10; i++) {
        const lost = fetch(`${pronghorn.url}/v2/shipments`, {
          method: 'POST',
          headers: { 'X-Pronghorn-Key': 'dev-pronghorn-key', 'Idempotency-Key': `key-${i}` },
          body: JSON.stringify(shipment),
          signal: AbortSignal.timeout(100),
        });
        await expect(lost).rejects.toThrow();
      }
      const created = pronghorn.control.state().parcels.length;
      expect(created).toBeGreaterThan(0);

      pronghorn.control.setFailures({ timeoutRate: 0 });
      for (let i = 0; i < 10; i++) expect((await post(`key-${i}`)).status).toBe(201);
      expect(pronghorn.control.state().parcels).toHaveLength(10);
    });
  });

  describe('voiding a label', () => {
    it('works until the parcel is collected, and can be repeated', async () => {
      await start();
      const { trackingNumber, labelUrl } = await book();
      const path = `/v2/shipments/${trackingNumber}`;
      expect((await call('DELETE', path)).status).toBe(204);
      expect((await call('DELETE', path)).status).toBe(204);
      expect((await call('GET', labelUrl)).status).toBe(404);
    });

    it('answers 409 after that', async () => {
      await start();
      const { trackingNumber } = await book();
      pronghorn.control.advance(trackingNumber, 'COLLECTED');
      expect((await call('DELETE', `/v2/shipments/${trackingNumber}`)).status).toBe(409);
    });
  });

  it('lists all events, oldest first', async () => {
    await start();
    const { trackingNumber } = await book();
    now = new Date('2026-07-14T14:00:00Z');
    pronghorn.control.advance(trackingNumber, 'OUT_FOR_DELIVERY');

    const answer = await call('GET', `/v2/shipments/${trackingNumber}/events`);
    const { events } = (await answer.json()) as { events: { status: string }[] };
    expect(events.map(({ status }) => status)).toEqual([
      'LABEL_CREATED',
      'COLLECTED',
      'IN_TRANSIT',
      'IN_TRANSIT',
      'OUT_FOR_DELIVERY',
    ]);
    expect(events.at(-1)).toEqual({
      eventId: expect.stringMatching(/^pxe_/),
      trackingNumber,
      status: 'OUT_FOR_DELIVERY',
      sequence: 5,
      occurredAt: '2026-07-14T14:00:00Z',
      location: { city: 'Denver', region: 'CO' },
    });
  });

  it('answers 404 for parcels it does not know', async () => {
    await start();
    expect((await call('GET', '/v2/shipments/PX000000000/events')).status).toBe(404);
    expect((await call('DELETE', '/v2/shipments/PX000000000')).status).toBe(404);
  });

  describe('when it fails', () => {
    it('answers 503 when it is down', async () => {
      await start({ failures: { errorRate: 1 } });
      const answer = await call('POST', '/v2/rates', rateRequest);
      expect(answer.status).toBe(503);
      expect(await answer.json()).toEqual({ error: { code: 'UNAVAILABLE' } });
    });

    it('answers 429 with Retry-After in seconds', async () => {
      await start({ failures: { rateLimitPerMinute: 1 } });
      await call('POST', '/v2/rates', rateRequest);
      now = new Date('2026-07-14T13:00:12.500Z');
      const answer = await call('POST', '/v2/rates', rateRequest);
      expect(answer.status).toBe(429);
      expect(answer.headers.get('Retry-After')).toBe('48');
    });
  });

  describe('webhooks', () => {
    let receiver: WebhookReceiver;

    beforeEach(async () => {
      receiver = await startWebhookReceiver();
    });
    afterEach(() => receiver.close());

    const events = () =>
      receiver.received.map(
        ({ body }) => JSON.parse(body) as { eventId: string; sequence: number },
      );

    it('sends the same events as the list, signed over the time and the body', async () => {
      await start({ webhooks: { url: receiver.url } });
      const { trackingNumber } = await book();
      pronghorn.control.advance(trackingNumber, 'DELIVERED');
      await pronghorn.control.flush();

      const answer = await call('GET', `/v2/shipments/${trackingNumber}/events`);
      expect({ events: events() }).toEqual(await answer.json());

      const { headers, body } = receiver.received[0]!;
      const digest = createHmac('sha256', 'dev-pronghorn-webhook-secret')
        .update(`${now.getTime() / 1000}.${body}`)
        .digest('hex');
      expect(headers['x-pronghorn-signature']).toBe(`t=${now.getTime() / 1000},v1=${digest}`);
      expect(headers['content-type']).toBe('application/json');
    });

    it('repeats an event with the same id and body', async () => {
      await start({ webhooks: { url: receiver.url }, failures: { duplicateEventRate: 1 } });
      await book();
      await pronghorn.control.flush();
      const [first, second] = receiver.received;
      expect(receiver.received).toHaveLength(2);
      expect(second!.body).toBe(first!.body);
    });

    it('can send a lower sequence after a higher one', async () => {
      await start({ webhooks: { url: receiver.url }, failures: { outOfOrderRate: 1 } });
      const { trackingNumber } = await book();
      pronghorn.control.advance(trackingNumber, 'COLLECTED');
      await pronghorn.control.flush();
      expect(events().map(({ sequence }) => sequence)).toEqual([2, 1]);
    });
  });
});
