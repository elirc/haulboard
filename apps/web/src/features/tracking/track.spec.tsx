import type { TrackedShipment } from '@haulboard/contracts';
import { screen, within } from '@testing-library/react';
import { failure, fakeApi } from '../../../test/fake-api';
import { renderApp } from '../../../test/render-app';
import { formatDate } from '../../format';

const inDays = (days: number) => new Date(Date.now() + days * 24 * 60 * 60_000).toISOString();
const PROMISED = inDays(3);
const ESTIMATED = inDays(2);

const tracked = (changes: Partial<TrackedShipment> = {}): TrackedShipment => ({
  reference: 'SHP-00000042',
  status: 'in_transit',
  statusOccurredAt: '2026-08-11T10:00:00.000Z',
  from: { city: 'Portland', region: 'OR', country: 'US' },
  to: { city: 'Salem', region: 'OR', country: 'US' },
  promisedAt: PROMISED,
  estimatedAt: null,
  deliveredAt: null,
  steps: [
    { status: 'booked', occurredAt: '2026-08-10T10:00:00.000Z' },
    { status: 'in_transit', occurredAt: '2026-08-11T10:00:00.000Z' },
  ],
  ...changes,
});

describe('the page behind a tracking link', () => {
  const open = (shipment: TrackedShipment) => {
    const calls = fakeApi({ 'GET /public/track/some-token': () => ({ body: shipment }) });
    renderApp({ path: '/track/some-token' });
    return calls;
  };

  it('works without a session, and lists the steps with the newest first', async () => {
    const calls = open(tracked());
    expect(await screen.findByRole('heading', { name: 'SHP-00000042' })).toBeInTheDocument();
    expect(screen.getByText('Salem, OR, US')).toBeInTheDocument();
    expect(screen.getByText(formatDate(PROMISED))).toBeInTheDocument();
    const steps = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(steps.map((step) => step.textContent)).toEqual([
      expect.stringMatching(/^In transit/),
      expect.stringMatching(/^Booked/),
    ]);
    expect(calls).toEqual(['GET /public/track/some-token']);
  });

  it('prefers the estimate to the promise', async () => {
    open(tracked({ estimatedAt: ESTIMATED }));
    expect(await screen.findByText(formatDate(ESTIMATED))).toBeInTheDocument();
    expect(screen.queryByText(formatDate(PROMISED))).not.toBeInTheDocument();
  });

  it('goes back to the promise when the estimate has passed', async () => {
    open(tracked({ estimatedAt: inDays(-1) }));
    expect(await screen.findByText(formatDate(PROMISED))).toBeInTheDocument();
  });

  it('gives no date when both have passed', async () => {
    open(tracked({ estimatedAt: inDays(-2), promisedAt: inDays(-1) }));
    expect(await screen.findByText('Salem, OR, US')).toBeInTheDocument();
    expect(screen.queryByText('Expected')).not.toBeInTheDocument();
  });

  it('gives no date while there is a problem', async () => {
    open(tracked({ status: 'exception' }));
    expect(await screen.findByText(/There is a problem on the way/)).toBeInTheDocument();
    expect(screen.queryByText('Expected')).not.toBeInTheDocument();
  });

  it('explains a link that does not work', async () => {
    fakeApi({
      'GET /public/track/old': () => failure(404, 'not_found', 'Tracking link not found'),
    });
    renderApp({ path: '/track/old' });
    expect(
      await screen.findByRole('heading', { name: 'This link does not work' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('offers to try again when there were too many requests', async () => {
    fakeApi({
      'GET /public/track/busy': () => failure(429, 'rate_limited', 'Too many tries'),
    });
    renderApp({ path: '/track/busy' });
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
