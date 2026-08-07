import type { DriverRoute, DriverStop } from '@haulboard/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { failure, fakeApi, fakeAuth, person, unauthorized } from '../../../test/fake-api';
import { renderApp, signIn } from '../../../test/render-app';
import { fitWithin } from './photo';
import { driverSections as sections } from './sections';

const stop = (position: number, changes: Partial<DriverStop> = {}): DriverStop => ({
  id: `stop-${position}`,
  position,
  kind: 'delivery',
  status: 'planned',
  shipment: { reference: `HB-2026-00000${position}`, parcelCount: 2 },
  cancelled: false,
  address: {
    name: `Shop ${position}`,
    line1: `${position} Test Street`,
    city: 'Salem',
    region: 'OR',
    postalCode: '97301',
    country: 'US',
    phone: '503-555-0142',
  },
  arrivedAt: null,
  finishedAt: null,
  failureReason: null,
  recipientName: null,
  ...changes,
});

const route = (stops: DriverStop[], changes: Partial<DriverRoute> = {}): DriverRoute => ({
  id: 'route-1',
  name: 'North, morning',
  day: '2026-07-28',
  warehouse: { id: 'warehouse-1', code: 'TEST', name: 'Test Warehouse' },
  status: 'started',
  vehicle: { id: 'vehicle-1', code: 'VAN-01' },
  startedAt: '2026-07-28T13:00:00.000Z',
  finishedAt: null,
  stops,
  ...changes,
});

const finished = { status: 'completed', finishedAt: '2026-07-28T14:10:00.000Z' } as const;
const arrived = { status: 'arrived', arrivedAt: '2026-07-28T14:00:00.000Z' } as const;

/** The driver's day behind the pages. Every step answers with `next`, or fails with `problem`. */
function open(path: string, first: DriverRoute[], next?: DriverRoute) {
  const session = fakeAuth(person('driver', 'Devon Driver'));
  const state = {
    routes: first,
    problem: undefined as (() => ReturnType<typeof failure>) | undefined,
    /** The bodies of all steps, also of the ones that failed. */
    sent: [] as unknown[],
  };
  const step = ({ body }: { body: unknown }) => {
    state.sent.push(body);
    if (!session.user) return unauthorized();
    if (state.problem) return state.problem();
    state.routes = next ? [next] : [];
    return { body: next };
  };
  const calls = fakeApi({
    ...session.routes,
    'GET /api/driver/routes': () => ({ body: { routes: state.routes } }),
    'POST /api/driver/stops/stop-1/arrive': step,
    'POST /api/driver/stops/stop-1/complete': step,
    'POST /api/driver/stops/stop-1/fail': step,
  });
  return Object.assign(state, { session, calls, user: renderApp({ path, sections }).user });
}

const goOffline = () => fireEvent(window, new Event('offline'));
const goOnline = () => fireEvent(window, new Event('online'));
const button = (name: string) => screen.findByRole('button', { name });
const photo = new File(['a photo'], 'IMG_0001.JPG', { type: 'image/jpeg' });

describe('today', () => {
  it('opens at once and shows the stops in order, with the next one', async () => {
    open('/', [
      route([
        stop(1, { kind: 'pickup', ...finished }),
        stop(2, { shipment: { reference: 'HB-2026-000002', parcelCount: 1 } }),
        stop(3),
      ]),
    ]);
    expect(await screen.findByRole('heading', { name: 'Today', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('Devon Driver')).toBeInTheDocument();
    expect(await screen.findByText('Jul 28, 2026 · VAN-01 · from Test Warehouse')).toBeVisible();
    expect(screen.getByText('1 of 3 stops done')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to stop 2' })).toHaveAttribute(
      'href',
      '/route/stops/stop-2',
    );
    const [first, second] = screen.getAllByRole('listitem');
    expect(first).toHaveTextContent('Shop 1');
    expect(first).toHaveTextContent('Pick up 2 parcels');
    expect(first).toHaveTextContent('Done');
    expect(second).toHaveTextContent('Deliver 1 parcel');
  });

  it('looks again for a route when the driver asks', async () => {
    const page = open('/route', []);
    expect(await screen.findByText('No route for you today')).toBeInTheDocument();
    page.routes = [route([stop(1)])];
    await page.user.click(await button('Look again'));
    expect(await screen.findByText('North, morning')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Look again' })).not.toBeInTheDocument();
  });

  it('shows a draft without starting on it', async () => {
    const { user } = open('/route', [route([stop(1)], { status: 'draft', startedAt: null })]);
    expect(await screen.findByText('Not started yet')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Go to stop 1' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: /Shop 1/ }));
    expect(await screen.findByText(/^This route has not started yet/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'I have arrived' })).not.toBeInTheDocument();
  });
});

describe('a stop', () => {
  const at = '/route/stops/stop-1';
  const fillIn = async (user: UserEvent) => {
    await user.type(await screen.findByLabelText('Who takes the goods?'), ' Jo Doe ');
    await user.upload(screen.getByLabelText('Photo'), photo);
  };

  it('has the address and a phone number to call, and starts with the arrival', async () => {
    const page = open(at, [route([stop(1), stop(2)])], route([stop(1, arrived), stop(2)]));
    expect(await screen.findByRole('heading', { name: 'Shop 1' })).toBeInTheDocument();
    expect(screen.getByText('1 Test Street')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '503-555-0142' })).toHaveAttribute(
      'href',
      'tel:5035550142',
    );
    expect(screen.queryByLabelText('Photo')).not.toBeInTheDocument();

    await page.user.click(await button('I have arrived'));
    expect(await screen.findByLabelText('Photo')).toBeInTheDocument();
    await waitFor(() => expect(page.sent).toEqual([{ occurredAt: expect.any(String) as string }]));
  });

  it('completes a delivery with a name and a photo, and goes back to the list', async () => {
    const page = open(
      at,
      [route([stop(1, arrived), stop(2)])],
      route([stop(1, { ...finished, recipientName: 'Jo Doe' }), stop(2)]),
    );
    await fillIn(page.user);
    await page.user.click(await button('Complete delivery'));

    expect(await screen.findByRole('heading', { name: 'Today' })).toBeInTheDocument();
    expect(screen.getByText('Stop 1 is done')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to stop 2' })).toBeInTheDocument();
    const form = page.sent[0] as FormData;
    expect(form.get('recipientName')).toBe('Jo Doe');
    expect(form.get('photo')).toMatchObject({ name: 'photo.jpg', size: photo.size });
    expect(form.has('signature')).toBe(false);
  });

  it('asks for a photo or a signature before it sends anything', async () => {
    const page = open(at, [route([stop(1, arrived)])]);
    await page.user.type(await screen.findByLabelText('Who takes the goods?'), 'Jo Doe');
    await page.user.click(await button('Complete delivery'));
    expect(screen.getByText('Add a photo or a signature')).toBeInTheDocument();
    expect(page.sent).toEqual([]);
  });

  it('keeps what was typed when something is wrong with it', async () => {
    const page = open(at, [route([stop(1, arrived)])]);
    page.problem = () => failure(422, 'invalid_input', 'Some fields are not valid');
    await fillIn(page.user);
    await page.user.click(await button('Complete delivery'));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByLabelText('Who takes the goods?')).toHaveValue(' Jo Doe ');
  });

  it('shows what the API refuses, and what the stop looks like by now', async () => {
    const page = open(at, [route([stop(1, arrived)])]);
    page.problem = () => {
      page.routes = [route([stop(1, { ...finished, status: 'failed', failureReason: 'Closed' })])];
      return failure(409, 'stop_failed', 'This stop is closed already');
    };
    await fillIn(page.user);
    await page.user.click(await button('Complete delivery'));
    expect(await screen.findByRole('heading', { name: 'Not done' })).toBeInTheDocument();
    expect(screen.getByText('Closed')).toBeInTheDocument();
    // A refusal is not repeated.
    expect(page.sent).toHaveLength(1);
  });

  it('closes a stop with a reason from the list or in own words', async () => {
    const reason = 'Nobody was there to take the goods';
    const failed = { ...finished, status: 'failed', failureReason: reason } as const;
    const page = open(at, [route([stop(1)])], route([stop(1, failed)]));
    page.problem = () => failure(422, 'invalid_input', 'Some fields are not valid');
    await page.user.click(await button('I could not deliver'));
    const dialog = screen.getByRole('dialog', { name: 'Could not deliver?' });
    const choice = within(dialog).getByLabelText('What happened?');
    await page.user.selectOptions(choice, 'Something else');
    await page.user.type(within(dialog).getByLabelText('Reason'), 'The road is closed');
    await page.user.click(within(dialog).getByRole('button', { name: 'Close this stop' }));
    expect(await within(dialog).findByRole('alert')).toBeInTheDocument();

    page.problem = undefined;
    await page.user.selectOptions(choice, reason);
    await page.user.click(within(dialog).getByRole('button', { name: 'Close this stop' }));
    expect(await screen.findByText('Stop 1 is closed')).toBeInTheDocument();
    expect(page.sent).toMatchObject([{ reason: 'The road is closed' }, { reason }]);
  });

  it('picks up without a proof', async () => {
    const pickup = stop(1, { kind: 'pickup', ...arrived });
    const page = open(at, [route([pickup])], route([{ ...pickup, ...finished }]));
    await page.user.click(await button('I have the goods'));
    expect(await screen.findByText('Stop 1 is done')).toBeInTheDocument();
    expect(page.sent).toEqual([{ occurredAt: expect.any(String) as string }]);
  });

  it('does not deliver what is not picked up yet', async () => {
    const { shipment } = stop(1);
    open('/route/stops/stop-2', [route([stop(1, { kind: 'pickup' }), stop(2, { shipment })])]);
    expect(await screen.findByText('Pick up these goods first, at stop 1.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'I have arrived' })).not.toBeInTheDocument();
  });

  it('skips the pickup of a shipment that was cancelled', async () => {
    const pickup = stop(1, { kind: 'pickup', cancelled: true });
    const page = open(at, [route([pickup])], route([{ ...pickup, ...finished, status: 'failed' }]));
    expect(await screen.findByText(/Leave the goods where they are/)).toBeInTheDocument();
    await page.user.click(await button('Skip this stop'));
    expect(await screen.findByText('Stop 1 is skipped')).toBeInTheDocument();
    expect(page.sent).toMatchObject([{ reason: 'The shipment was cancelled' }]);
  });

  it('explains a stop that is not there any more', async () => {
    open('/route/stops/stop-9', [route([stop(1)])]);
    expect(await screen.findByText('This stop is not on your route')).toBeInTheDocument();
  });
});

describe('without a connection', () => {
  const at = '/route/stops/stop-1';
  afterEach(goOnline);

  /** Completes the delivery at stop 1 without a connection, and goes back to the list. */
  async function deliverOffline({ user }: { user: UserEvent }) {
    await user.type(await screen.findByLabelText('Who takes the goods?'), 'Jo Doe');
    await user.upload(screen.getByLabelText('Photo'), photo);
    goOffline();
    await user.click(await button('Complete delivery'));
    await user.click(await screen.findByRole('link', { name: 'Go on with your route' }));
    await screen.findByRole('heading', { name: 'Today' });
  }

  it('lets the driver work on, and sends everything in order afterwards', async () => {
    const page = open(
      at,
      [route([stop(1), stop(2)])],
      route([stop(1, { ...finished, recipientName: 'Jo Doe' }), stop(2)]),
    );
    const arrive = await button('I have arrived');
    goOffline();
    await page.user.click(arrive);
    expect(await screen.findByText(/^Not sent yet, because/)).toBeInTheDocument();
    await deliverOffline(page);

    expect(screen.getByRole('link', { name: 'Go to stop 2' })).toBeInTheDocument();
    const [first] = screen.getAllByRole('listitem');
    expect(first).toHaveTextContent('Not sent yet');
    await page.user.click(screen.getByRole('link', { name: /Shop 1/ }));
    expect(await screen.findByText('Taken by Jo Doe')).toBeInTheDocument();
    await page.user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(page.sent).toEqual([]);

    goOnline();
    expect(await screen.findByLabelText('Email')).toBeInTheDocument();
    expect(page.calls.filter((call) => call.startsWith('POST'))).toEqual([
      'POST /api/driver/stops/stop-1/arrive',
      'POST /api/driver/stops/stop-1/complete',
      'POST /api/auth/logout',
    ]);
  });

  it('keeps trying for as long as nobody answers, with the time of the first tap', async () => {
    const page = open(at, [route([stop(1, arrived)])], route([stop(1, finished)]));
    page.problem = () => {
      if (page.sent.length <= 10) throw new TypeError('Failed to fetch');
      // The first answer in a long time is a fault. That is no reason to give up either.
      page.problem = undefined;
      return failure(503, 'unavailable', 'Try again in a moment');
    };
    await deliverOffline(page);
    goOnline();
    await waitFor(() => expect(page.sent).toHaveLength(12));
    expect(await screen.findByText('Done')).toBeInTheDocument();
    const times = page.sent.map((form) => (form as FormData).get('occurredAt'));
    expect(new Set(times).size).toBe(1);
  });

  it('gives up on a server that stays broken, and says so', async () => {
    const page = open(at, [route([stop(1, arrived)])]);
    page.problem = () => failure(503, 'unavailable', 'Try again in a moment');
    await deliverOffline(page);
    goOnline();
    expect(await screen.findByText(/^Stop 1 was not saved/)).toBeInTheDocument();
    expect(page.sent).toHaveLength(11);
  });

  it('tells the driver on any page when the API refuses it in the end', async () => {
    const page = open(at, [route([stop(1, arrived), stop(2)])]);
    page.problem = () => failure(409, 'stop_failed', 'This stop is closed already');
    await deliverOffline(page);
    goOnline();
    expect(
      await screen.findByText('Stop 1 was not saved. This stop is closed already'),
    ).toBeInTheDocument();
    expect(page.sent).toHaveLength(1);
    expect(await screen.findByRole('link', { name: 'Go to stop 1' })).toBeInTheDocument();
  });

  it('waits for the same driver after the session ended, and not for the next one', async () => {
    const page = open(at, [route([stop(1, arrived)])], route([stop(1, finished)]));
    await deliverOffline(page);
    const devon = page.session.user;
    page.session.user = null;
    page.session.signsInAs = person('driver', 'Sam Driver');
    goOnline();
    await signIn(page.user);
    expect(await screen.findByText('Sam Driver')).toBeInTheDocument();
    await page.user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(page.sent).toHaveLength(1);

    page.session.signsInAs = devon;
    await signIn(page.user);
    await waitFor(() => expect(page.sent).toHaveLength(2));
    expect(await screen.findByText('Done')).toBeInTheDocument();
  });
});

describe('signature', () => {
  // jsdom cannot draw and has no pointer capture.
  const pen = { fillRect: jest.fn(), clearRect: jest.fn(), beginPath: jest.fn() };
  const line = { moveTo: jest.fn(), lineTo: jest.fn(), stroke: jest.fn() };
  const { getContext, toBlob } = HTMLCanvasElement.prototype;
  beforeAll(() => {
    HTMLCanvasElement.prototype.getContext = (() => ({ ...pen, ...line })) as never;
    HTMLCanvasElement.prototype.toBlob = (done) => done(new Blob(['a signature']));
    HTMLCanvasElement.prototype.setPointerCapture = () => undefined;
  });
  afterAll(() => {
    Object.assign(HTMLCanvasElement.prototype, { getContext, toBlob });
  });

  it('is enough without a photo, and can be cleared', async () => {
    const page = open(
      '/route/stops/stop-1',
      [route([stop(1, arrived)])],
      route([stop(1, finished)]),
    );
    const pad = await screen.findByRole('img', { name: 'Not signed yet' });
    const sign = () =>
      page.user.pointer([
        { keys: '[TouchA>]', target: pad, coords: { clientX: 10, clientY: 10 } },
        // The palm of the hand comes down and goes up again. It neither draws nor ends the line.
        { keys: '[TouchB]', target: pad, coords: { clientX: 200, clientY: 90 } },
        { pointerName: 'TouchA', target: pad, coords: { clientX: 60, clientY: 40 } },
        { keys: '[/TouchA]', target: pad },
      ]);
    await sign();
    expect(await screen.findByRole('img', { name: 'Signed' })).toBeInTheDocument();
    expect(line.stroke).toHaveBeenCalledTimes(2);

    await page.user.click(await button('Clear'));
    await page.user.type(screen.getByLabelText('Who takes the goods?'), 'Jo Doe');
    await page.user.click(await button('Complete delivery'));
    expect(screen.getByText('Add a photo or a signature')).toBeInTheDocument();

    await sign();
    await page.user.click(await button('Complete delivery'));
    await waitFor(() => expect(page.sent).toHaveLength(1));
    const form = page.sent[0] as FormData;
    expect(form.get('signature')).toMatchObject({ name: 'signature.png' });
    expect(form.has('photo')).toBe(false);
  });
});

describe('fitWithin', () => {
  it('makes a photo smaller in the same shape, and never larger', () => {
    expect(fitWithin(1600, 4000, 3000)).toEqual([1600, 1200]);
    expect(fitWithin(1600, 3000, 4000)).toEqual([1200, 1600]);
    expect(fitWithin(1600, 800, 600)).toEqual([800, 600]);
  });
});
