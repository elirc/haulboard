import { shipmentEmail, shipmentSms } from './shipment-messages';

const problem = {
  title: 'SHP-00000007 ran into a problem',
  body: 'Nobody was there to receive it',
  occurredAt: '2026-07-14T13:05:00.000Z',
};
const delivered = { ...problem, title: 'SHP-00000007 was delivered', body: null };

describe('shipmentEmail', () => {
  it('says what happened, why, and where to look', () => {
    const email = shipmentEmail(problem, {
      name: 'Ada',
      shipmentUrl: 'https://app.haulboard.example/shipments/1',
    });
    expect(email).toEqual({
      subject: 'SHP-00000007 ran into a problem',
      body: [
        'Hello Ada,',
        'SHP-00000007 ran into a problem: Nobody was there to receive it',
        'See the shipment: https://app.haulboard.example/shipments/1',
        'You can choose which emails you get in your notification settings.',
      ].join('\n\n'),
    });
  });
});

describe('shipmentSms', () => {
  it('names the sender and the shipment', () => {
    expect(shipmentSms(delivered)).toBe('Haulboard: SHP-00000007 was delivered.');
  });

  it('cuts a long reason, so that it stays one text', () => {
    const sms = shipmentSms({ ...problem, body: 'Wrong address. '.repeat(20) });
    expect(sms).toHaveLength(160);
    expect(sms).toMatch(/^Haulboard: SHP-00000007 ran into a problem: Wrong address\..*\.\.\.$/);
  });
});
