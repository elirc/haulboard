import { pronghornSignatureProblem } from './pronghorn.webhook';

const SENT_AT = 1784034300;
const BODY = '{"eventId":"pxe_1"}';
/** From `openssl dgst -sha256 -hmac secret`, over the time, a dot and the body. */
const DIGEST = '3a998926ebf4ab525d4ba8753adb65ea7e73d4fa8cdb89978aa85a129efa7462';

const check = ({
  header = `t=${SENT_AT},v1=${DIGEST}` as string | undefined,
  body = BODY,
  secret = 'secret',
  ageMs = 0,
}) => pronghornSignatureProblem(secret, header, Buffer.from(body), SENT_AT * 1000 + ageMs);

describe('pronghornSignatureProblem', () => {
  it('accepts a good signature for five minutes, whichever clock is ahead', () => {
    expect(check({})).toBeNull();
    expect(check({ ageMs: 300_000 })).toBeNull();
    expect(check({ ageMs: -300_000 })).toBeNull();
    expect(check({ ageMs: 300_001 })).toBe('too old');
    expect(check({ ageMs: -300_001 })).toBe('too old');
  });

  it('notices a change in the body, in the time and in the secret', () => {
    expect(check({ body: `${BODY} ` })).toBe('wrong');
    expect(check({ header: `t=${SENT_AT + 1},v1=${DIGEST}` })).toBe('wrong');
    expect(check({ secret: 'other' })).toBe('wrong');
  });

  it.each([
    'hello',
    `v1=${DIGEST}`,
    `t=,v1=${DIGEST}`,
    `t=${SENT_AT},v1=${DIGEST.slice(1)}`,
    `t=${SENT_AT},v1=${DIGEST},v1=${DIGEST}`,
  ])('refuses %j without an error', (header) => {
    expect(check({ header })).toBe('malformed');
  });

  it('refuses a request without a signature', () => {
    expect(pronghornSignatureProblem('secret', undefined, Buffer.from(BODY), 0)).toBe('missing');
    expect(check({ header: '' })).toBe('missing');
  });
});
