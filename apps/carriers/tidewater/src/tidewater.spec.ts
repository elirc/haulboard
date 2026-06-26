import type { RunningCarrier } from '@haulboard/carrier-kit';
import { startTidewater, type TidewaterOptions } from './tidewater';

const goods = `
  <Origin zip="60607" country="US"/>
  <Destination zip="80202" country="US"/>
  <Handling><Unit weightKg="240.5" lengthCm="120" widthCm="80" heightCm="100"/></Handling>`;
const booking = (reference: string) =>
  `<BookingRequest reference="${reference}" rateCode="LTL-STD">${goods}</BookingRequest>`;
const about = (operation: string, pro: string) =>
  `<${operation}><ProNumber>${pro}</ProNumber></${operation}>`;

describe('Tidewater Freight', () => {
  let tidewater: RunningCarrier;
  let now: Date;

  const start = async (options: TidewaterOptions = {}) => {
    tidewater = await startTidewater({ now: () => now, ...options });
  };
  const authorization = (password = 'dev-tidewater-password') => ({
    Authorization: `Basic ${Buffer.from(`haulboard:${password}`).toString('base64')}`,
  });
  /** The answer without the XML declaration. Every answer has to be a 200. */
  const send = async (body: string, headers = authorization()) => {
    const answer = await fetch(`${tidewater.url}/gateway`, { method: 'POST', headers, body });
    expect(answer.status).toBe(200);
    expect(answer.headers.get('Content-Type')).toBe('application/xml');
    return (await answer.text()).replace(/^<\?xml[^>]*\?>\n/, '');
  };
  const book = async (reference = 'SHP-00012345-1') =>
    /<ProNumber>(.*)<\/ProNumber>/.exec(await send(booking(reference)))![1]!;
  const track = async (pro: string, since = '2026-07-14 00:00') => {
    const xml = await send(
      `<TrackRequest since="${since}"><ProNumber>${pro}</ProNumber></TrackRequest>`,
    );
    const events = [...xml.matchAll(/<Event id="(\d+)" code="(\w+)" at="([^"]+)"/g)];
    return events
      .map(([, id, code, at]) => ({ id, code, at }))
      .sort((a, b) => `${a.at}${a.code}`.localeCompare(`${b.at}${b.code}`));
  };
  const codes = (events: { code: string | undefined }[]) => events.map(({ code }) => code);

  beforeEach(() => {
    now = new Date('2026-07-14T18:00:00Z'); // 13:00 in Chicago
  });
  afterEach(() => tidewater.close());

  it('rates the example in the contract', async () => {
    await start();
    expect(await send(`<RateRequest>${goods}</RateRequest>`)).toBe(
      '<RateResponse>' +
        '<Rate code="LTL-STD" days="5"><Total currency="USD">184.20</Total></Rate>' +
        '<Rate code="LTL-PRI" days="3"><Total currency="USD">251.75</Total></Rate>' +
        '</RateResponse>',
    );
  });

  describe('faults, all with status 200', () => {
    it.each([
      ['text that is not XML', 'hello', 'VAL-001'],
      ['an element that is not closed', '<RateRequest>', 'VAL-001'],
      ['a missing part', '<RateRequest><Origin zip="1" country="US"/></RateRequest>', 'VAL-002'],
      ['an unknown operation', '<QuoteRequest/>', 'VAL-003'],
      ['an unknown pro number', about('LabelRequest', 'TW-0000000000'), 'VAL-004'],
    ])('refuses %s', async (_case, body, code) => {
      await start();
      expect(await send(body)).toContain(`<Fault code="${code}">`);
    });

    it('refuses a wrong password', async () => {
      await start();
      const answer = await send(`<RateRequest>${goods}</RateRequest>`, authorization('wrong'));
      expect(answer).toContain('<Fault code="AUT-001">');
    });

    it('escapes what the caller sent', async () => {
      await start();
      const answer = await send(about('CancelRequest', 'a&amp;b &lt;c&gt;'));
      expect(answer).toBe('<Fault code="VAL-004">No booking a&amp;b &lt;c&gt;</Fault>');
    });

    it('reports an outage and a rate limit', async () => {
      await start({ failures: { errorRate: 1 } });
      const request = `<RateRequest>${goods}</RateRequest>`;
      expect(await send(request)).toBe('<Fault code="SYS-500">Host unavailable</Fault>');

      tidewater.control.setFailures({ errorRate: 0, rateLimitPerMinute: 1 });
      expect(await send(request)).toContain('<RateResponse>');
      expect(await send(request)).toBe('<Fault code="THR-001">Too many requests</Fault>');
      now = new Date('2026-07-14T18:01:00Z');
      expect(await send(request)).toContain('<RateResponse>');
    });
  });

  describe('booking', () => {
    it('returns the first pro number for a repeated reference', async () => {
      await start();
      const pro = await book('SHP-1-1');
      expect(pro).toMatch(/^TW-\d{10}$/);
      expect(await book('SHP-1-1')).toBe(pro);
      expect(await book('SHP-1-2')).not.toBe(pro);
    });

    it('has the label ready a few seconds later', async () => {
      await start();
      const answer = await send(booking('SHP-1-1'));
      expect(answer).toContain('<Label status="PENDING"/>');
      const pro = await book('SHP-1-1');
      expect(await send(about('LabelRequest', pro))).toBe('<LabelResponse status="PENDING"/>');

      now = new Date('2026-07-14T18:00:03Z');
      const url = `${tidewater.url}/labels/${pro}.pdf`;
      expect(await send(about('LabelRequest', pro))).toBe(
        `<LabelResponse status="READY"><Url>${url}</Url></LabelResponse>`,
      );
      const label = await fetch(url, { headers: authorization() });
      expect(label.headers.get('Content-Type')).toBe('application/pdf');
      expect(await label.text()).toContain(pro);
    });

    it('is cancelled until it is picked up, and keeps its reference', async () => {
      await start();
      const pro = await book('SHP-1-1');
      const cancelled = '<CancelResponse status="CANCELLED"/>';
      expect(await send(about('CancelRequest', pro))).toBe(cancelled);
      expect(await send(about('CancelRequest', pro))).toBe(cancelled);
      expect(await send(booking('SHP-1-1'))).toBe(
        `<BookingResponse><ProNumber>${pro}</ProNumber>` +
          '<Label status="CANCELLED"/></BookingResponse>',
      );
    });

    it('is not cancelled after that', async () => {
      await start();
      const pro = await book();
      tidewater.control.advance(pro, 'AF');
      expect(await send(about('CancelRequest', pro))).toContain('<Fault code="VAL-005">');
    });
  });

  describe('tracking', () => {
    it('lists events in Chicago time', async () => {
      await start();
      const pro = await book();
      now = new Date('2026-07-14T18:10:00Z');
      tidewater.control.advance(pro, 'X1');
      expect(await track(pro)).toEqual([
        { id: expect.any(String), code: 'BK', at: '2026-07-14 13:00' },
        { id: expect.any(String), code: 'AF', at: '2026-07-14 13:05' },
        { id: expect.any(String), code: 'X1', at: '2026-07-14 13:10' },
      ]);
    });

    it('filters by when an event was recorded, not by when it happened', async () => {
      await start({ holdMs: 60_000 });
      const pro = await book();
      now = new Date('2026-07-14T18:10:00Z');
      tidewater.control.setFailures({ outOfOrderRate: 1 });
      tidewater.control.advance(pro, 'AF');
      expect(codes(await track(pro))).toEqual(['BK']);

      now = new Date('2026-07-14T21:00:00Z');
      tidewater.control.advance(pro, 'X1');
      expect(await track(pro, '2026-07-14 15:30')).toEqual([
        { id: expect.any(String), code: 'AF', at: '2026-07-14 13:10' },
        { id: expect.any(String), code: 'X1', at: '2026-07-14 16:00' },
      ]);
    });

    it('lists a duplicate twice with the same id', async () => {
      await start({ failures: { duplicateEventRate: 1 } });
      const events = await track(await book());
      expect(codes(events)).toEqual(['BK', 'BK']);
      expect(events[0]!.id).toBe(events[1]!.id);
    });

    it('lists events in no particular order', async () => {
      await start();
      const pro = await book();
      tidewater.control.advance(pro, 'D1');
      const request = about('TrackRequest', pro);
      const orders = new Set<string>();
      for (let i = 0; i < 10; i++) orders.add(await send(request));
      expect(orders.size).toBeGreaterThan(1);
    });

    it('leaves out pro numbers it does not know', async () => {
      await start();
      const pro = await book();
      const answer = await send(
        `<TrackRequest><ProNumber>TW-0</ProNumber><ProNumber>${pro}</ProNumber></TrackRequest>`,
      );
      expect(answer.match(/<Shipment /g)).toHaveLength(1);
      expect(answer).toContain(`<Shipment pro="${pro}">`);
    });

    it('takes at most 50 pro numbers', async () => {
      await start();
      const request = (count: number) =>
        `<TrackRequest>${'<ProNumber>TW-0</ProNumber>'.repeat(count)}</TrackRequest>`;
      expect(await send(request(50))).toBe('<TrackResponse/>');
      expect(await send(request(51))).toContain('<Fault code="VAL-002">');
    });
  });
});
