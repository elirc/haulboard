import { useQuery } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import { failure, fakeApi, fakeAuth, person, unauthorized } from '../../test/fake-api';
import { renderApp, signIn } from '../../test/render-app';
import { api } from '../api/client';
import type { Section } from '../app/section';
import { Button, PageHeader } from '../components';

function StockPage() {
  const stock = useQuery({
    queryKey: ['/api/stock'],
    queryFn: ({ signal }) => api.get<{ note: string }>('/api/stock', { signal }),
  });
  return (
    <>
      <PageHeader title="Stock" />
      <p>{stock.data?.note}</p>
      <Button onClick={() => void stock.refetch()}>Refresh</Button>
    </>
  );
}

const sections: Section[] = [
  {
    path: 'stock',
    label: 'Stock',
    group: 'Warehouse',
    roles: ['warehouse'],
    routes: [{ index: true, element: <StockPage /> }],
  },
];
const heading = (name: string) => screen.findByRole('heading', { name, level: 1 });
const wren = person('warehouse', 'Wren');
const robin = person('warehouse', 'Robin');

describe('signing in', () => {
  it('asks people to sign in and then opens the page they wanted', async () => {
    fakeApi({ ...fakeAuth(null, wren).routes, 'GET /api/stock': () => ({ body: { note: 'ok' } }) });
    const { user } = renderApp({ path: '/stock', sections });

    await signIn(user);
    expect(await heading('Stock')).toBeInTheDocument();
  });

  it('shows why the API refused and keeps the form', async () => {
    fakeApi({
      'GET /api/auth/me': unauthorized,
      'POST /api/auth/login': () =>
        failure(401, 'unauthorized', 'Email or password is not correct'),
    });
    const { user } = renderApp();

    await signIn(user);
    expect(await screen.findByRole('alert')).toHaveTextContent('Email or password is not correct');
    expect(screen.getByLabelText('Email')).toHaveValue('someone@test.example');
  });

  it('puts a message about a field next to that field', async () => {
    const details = [{ path: 'email', message: 'Invalid email address' }];
    fakeApi({
      'GET /api/auth/me': unauthorized,
      'POST /api/auth/login': () =>
        failure(422, 'invalid_input', 'Some fields are not valid', details),
    });
    const { user } = renderApp();

    await signIn(user);
    await waitFor(() =>
      expect(screen.getByLabelText('Email')).toHaveAccessibleDescription('Invalid email address'),
    );
  });

  it('points at an empty field before it asks the API', async () => {
    const calls = fakeApi(fakeAuth(null).routes);
    const { user } = renderApp();

    await user.type(await screen.findByLabelText('Email'), 'wren@test.example{Enter}');
    const password = screen.getByLabelText('Password');
    expect(password).toHaveAccessibleDescription('Enter your password');
    expect(password).toHaveFocus();
    expect(calls).not.toContain('POST /api/auth/login');
  });
});

describe('when the session ends', () => {
  it('goes to sign-in after a 401 and comes back to the same page', async () => {
    const auth = fakeAuth(wren);
    fakeApi({
      ...auth.routes,
      'GET /api/stock': () => (auth.user ? { body: { note: 'Bin A-01' } } : unauthorized()),
    });
    const { user } = renderApp({ path: '/stock?bin=A-01', sections });
    expect(await screen.findByText('Bin A-01')).toBeInTheDocument();

    auth.user = null;
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByText(/Your session has ended/)).toBeInTheDocument();

    await signIn(user);
    expect(await screen.findByText('Bin A-01')).toBeInTheDocument();
  });

  it('does not open the page of the last person for somebody else', async () => {
    const auth = fakeAuth(wren, robin);
    fakeApi({
      ...auth.routes,
      'GET /api/stock': () => (auth.user ? { body: { note: 'Bin A-01' } } : unauthorized()),
    });
    const { user } = renderApp({ path: '/stock?bin=A-01', sections });
    expect(await screen.findByText('Bin A-01')).toBeInTheDocument();

    auth.user = null;
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await signIn(user);
    expect(await heading('Home')).toBeInTheDocument();
  });

  it('stays signed out when an older check of the session answers late', async () => {
    let sessionEnded = false;
    let answerLate: (() => void) | undefined;
    fakeApi({
      ...fakeAuth(wren).routes,
      'GET /api/auth/me': () => {
        const answer = { body: { user: wren } };
        if (!sessionEnded) return answer;
        return new Promise((resolve) => {
          answerLate = () => resolve(answer);
        });
      },
      'GET /api/stock': () => (sessionEnded ? unauthorized() : { body: { note: 'Bin A-01' } }),
    });
    const { user } = renderApp({ path: '/stock', sections });
    expect(await screen.findByText('Bin A-01')).toBeInTheDocument();

    // The 401 makes the app check the session. That answer is still on its way.
    sessionEnded = true;
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(answerLate).toBeDefined());
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText('You are signed out.')).toBeInTheDocument();

    await act(async () => answerLate?.());
    expect(screen.getByText('You are signed out.')).toBeInTheDocument();
  });

  it('starts at Home after signing out, without anything from the last person', async () => {
    const auth = fakeAuth(wren);
    fakeApi({
      ...auth.routes,
      'GET /api/stock': () => ({ body: { note: `For ${auth.user?.name}` } }),
    });
    const { user } = renderApp({ path: '/stock', sections });
    expect(await screen.findByText('For Wren')).toBeInTheDocument();

    auth.signsInAs = robin;
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText('You are signed out.')).toBeInTheDocument();

    await signIn(user);
    expect(await heading('Home')).toBeInTheDocument();
    const navigation = screen.getByRole('navigation', { name: 'Main' });
    await user.click(within(navigation).getByRole('link', { name: 'Stock' }));
    expect(await screen.findByText('For Robin')).toBeInTheDocument();
  });

  it('stays signed in and says so when signing out fails', async () => {
    fakeApi({
      ...fakeAuth(wren).routes,
      'POST /api/auth/logout': () => failure(500, 'internal', 'Something went wrong on our side'),
    });
    const { user } = renderApp();

    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText(/You are still signed in/)).toBeInTheDocument();
    expect(await heading('Home')).toBeInTheDocument();
  });
});

it('offers another try when the API cannot say who is signed in', async () => {
  let up = false;
  const auth = fakeAuth(wren);
  fakeApi({
    ...auth.routes,
    'GET /api/auth/me': () =>
      up ? auth.routes['GET /api/auth/me']() : failure(500, 'internal', 'Something went wrong'),
  });
  const { user } = renderApp();
  expect(await screen.findByText('req_test')).toBeInTheDocument();

  up = true;
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await heading('Home')).toBeInTheDocument();
});
