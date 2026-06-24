import type { CarrierOptions, RunningCarrier } from './carrier';
import { startToy } from './test-support/toy-carrier';
import { startWebhookReceiver, type WebhookReceiver } from './webhook-receiver';
import type { WebhookFormat } from './webhooks';

describe('webhooks', () => {
  let receiver: WebhookReceiver;
  let toy: RunningCarrier;

  const start = async (options: CarrierOptions = {}, format: Partial<WebhookFormat> = {}) => {
    const webhooks = { url: receiver.url, retryDelaysMs: [1, 1, 1], ...options.webhooks };
    toy = await startToy({ ...options, webhooks }, format);
  };
  /** Books a parcel and delivers it: events 1, 2 and 3. */
  const deliverParcel = async () => {
    await fetch(`${toy.url}/T1`, { method: 'POST' });
    toy.control.advance('T1', 'HOME');
    await toy.control.flush();
  };
  /** The sequence numbers in each request. */
  const batches = () => receiver.received.map(({ body }) => JSON.parse(body) as number[]);

  beforeEach(async () => {
    receiver = await startWebhookReceiver();
  });
  afterEach(async () => {
    await toy.close();
    await receiver.close();
  });

  it('sends each event once and in order', async () => {
    await start();
    await deliverParcel();
    expect(batches()).toEqual([[1], [2], [3]]);
    expect(toy.control.state().counters).toMatchObject({ events: 3, webhooksDelivered: 3 });
  });

  it('sends nothing without an address, and starts when it gets one', async () => {
    await start({ webhooks: { url: undefined } });
    await fetch(`${toy.url}/T1`, { method: 'POST' });
    toy.control.sendWebhooksTo(receiver.url);
    toy.control.advance('T1', 'MOVING');
    await toy.control.flush();
    expect(batches()).toEqual([[2]]);
  });

  it('sends duplicates', async () => {
    await start({ failures: { duplicateEventRate: 1 } });
    await deliverParcel();
    expect(batches()).toEqual([[1], [1], [2], [2], [3], [3]]);
  });

  it('holds an event back until the next one has gone out', async () => {
    await start({ failures: { outOfOrderRate: 1 } });
    await deliverParcel();
    expect(batches()).toEqual([[2], [1], [3]]);
  });

  it('sends a held event after a while when nothing follows', async () => {
    await start({ failures: { outOfOrderRate: 1 }, holdMs: 30 });
    const sent = new Promise<void>((resolve) => {
      receiver.answerWith(() => {
        resolve();
        return 200;
      });
    });
    await fetch(`${toy.url}/T1`, { method: 'POST' });
    await sent;
    expect(batches()).toEqual([[1]]);
  });

  it('tries again after an error, with the same body and a new signature', async () => {
    let seconds = 0;
    await start({ now: () => new Date(Date.UTC(2026, 6, 14, 10, 0, seconds++)) });
    receiver.answerWith((count) => (count < 3 ? 500 : 200));
    await fetch(`${toy.url}/T1`, { method: 'POST' });
    await toy.control.flush();

    expect(batches()).toEqual([[1], [1], [1]]);
    const times = receiver.received.map(({ headers }) => headers['x-sent-at']);
    expect(new Set(times).size).toBe(3);
  });

  it.each([
    ['a redirect', 302],
    ['no answer in time', null],
  ])('counts %s as a failure', async (_case, answer) => {
    await start({ webhooks: { timeoutMs: 100 } });
    receiver.answerWith((count) => (count === 1 ? answer : 200));
    await fetch(`${toy.url}/T1`, { method: 'POST' });
    await toy.control.flush();
    expect(batches()).toEqual([[1], [1]]);
  });

  it('gives up after the last retry', async () => {
    await start();
    receiver.answerWith(() => 500);
    await fetch(`${toy.url}/T1`, { method: 'POST' });
    await toy.control.flush();
    expect(receiver.received).toHaveLength(4);
    expect(toy.control.state().counters).toMatchObject({ webhooksFailed: 4, eventsGivenUp: 1 });
  });

  it('does not let a failed event hold up the next ones', async () => {
    await start({ webhooks: { retryDelaysMs: [150] } });
    receiver.answerWith((count) => (count === 1 ? 500 : 200));
    await deliverParcel();
    expect(batches()).toEqual([[1], [2], [3], [1]]);
  });

  describe('in batches', () => {
    const format = { maxBatch: 10, lingerMs: 10_000 };

    it('collects events that happen close together', async () => {
      await start({}, format);
      await deliverParcel();
      expect(batches()).toEqual([[1, 2, 3]]);
    });

    it('never puts more in a request than the limit', async () => {
      await start({}, { ...format, maxBatch: 2 });
      await deliverParcel();
      expect(batches()).toEqual([[1, 2], [3]]);
    });

    it('sends a late event in a later request than the one that overtook it', async () => {
      await start({ failures: { outOfOrderRate: 1 } }, format);
      await deliverParcel();
      expect(batches()).toEqual([[2], [1], [3]]);
    });

    it('regroups the events of a failed batch', async () => {
      await start({}, format);
      receiver.answerWith((count) => (count === 1 ? 503 : 200));
      await deliverParcel();
      expect(batches()).toEqual([[1, 2, 3], [1, 2], [3]]);
    });
  });
});
