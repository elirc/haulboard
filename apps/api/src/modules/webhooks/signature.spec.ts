import { createHmac } from 'node:crypto';
import { newSecret, signatureHeader } from './signature';

const now = new Date('2026-07-14T09:31:07.900Z');

describe('signatureHeader', () => {
  it('signs the time and the body, as the event catalogue describes it', () => {
    const expected = createHmac('sha256', 'a-secret').update('1784021467.{"id":"1"}').digest('hex');
    expect(signatureHeader(['a-secret'], '{"id":"1"}', now)).toBe(`t=1784021467,v1=${expected}`);
  });

  it('has one signature for each secret, the newest first', () => {
    const [time, first, second] = signatureHeader(['new', 'old'], 'x', now).split(',');
    expect(signatureHeader(['new'], 'x', now)).toBe(`${time},${first}`);
    expect(signatureHeader(['old'], 'x', now)).toBe(`${time},${second}`);
  });
});

it('never makes the same secret twice', () => {
  expect(newSecret()).not.toBe(newSecret());
  expect(newSecret()).toMatch(/^hbws_[\w-]{43}$/);
});
