import { kestrelDigestMatches, readKestrelWebhook } from './kestrel.webhook';

describe('kestrelDigestMatches', () => {
  it('accepts the digest of the body', () => {
    // From `openssl dgst -sha256 -hmac secret -binary | openssl base64`.
    const header = 'sha256=i/s7qglIe6jjS/k4rJOSHMCFpbYZ6Wa1QqWqY1GNzQM=';
    const body = Buffer.from('{"batch":"b_1","scans":[]}');
    expect(kestrelDigestMatches('secret', header, body)).toBe(true);
  });
});

describe('readKestrelWebhook', () => {
  const scan = { parcelRef: 'KC-7F3K9Q', code: 'OFD', ts: 1784034300, place: 'Denver CO' };
  const read = (...scans: unknown[]) =>
    readKestrelWebhook(JSON.stringify({ batch: 'b_20260714_7F3K9Q', scans }));

  it('reads every scan of the batch', () => {
    const { events, unreadable } = read(scan, { ...scan, code: 'DLV', ts: 1784034900 });
    expect(unreadable).toEqual([]);
    expect(events).toMatchObject([
      {
        trackingNumber: 'KC-7F3K9Q',
        code: 'OFD',
        status: 'out_for_delivery',
        city: 'Denver',
        region: 'CO',
        occurredAt: new Date('2026-07-14T13:05:00Z'),
      },
      { code: 'DLV', status: 'delivered', occurredAt: new Date('2026-07-14T13:15:00Z') },
    ]);
  });

  it('says which scans it cannot read, and reads the others', () => {
    const { ts: _left, ...withoutTime } = scan;
    const { events, unreadable } = read(withoutTime, scan, 'hello');
    expect(events).toMatchObject([{ code: 'OFD' }]);
    expect(unreadable).toEqual([
      expect.stringMatching(/^scan 1: .*ts/s),
      expect.stringMatching(/^scan 3: /),
    ]);
  });

  it.each(['not json', '[]', '{}', '{"batch":"b_1","scans":[]}', '{"scans":[{}]}'])(
    'refuses %j',
    (body) => {
      expect(() => readKestrelWebhook(body)).toThrow();
    },
  );
});
