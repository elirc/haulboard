import { screen } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { failure, fakeApi, fakeAuth, person } from '../../test/fake-api';
import { renderApp } from '../../test/render-app';

const PATH = '/set-password#token=one-time-token';
const GOOD = 'a long password';

async function choose(user: UserEvent, password: string, repeat: string) {
  await user.type(await screen.findByLabelText('New password'), password);
  await user.type(screen.getByLabelText('Repeat the password'), repeat);
  await user.click(screen.getByRole('button', { name: 'Set password' }));
}

describe('choosing a password', () => {
  it('sends the token, and leads to sign-in even when somebody else is signed in', async () => {
    let sent: unknown;
    fakeApi({
      ...fakeAuth(person('admin')).routes,
      'POST /api/auth/set-password': ({ body }) => {
        sent = body;
        return { status: 204 };
      },
    });
    const { user } = renderApp({ path: PATH });
    await choose(user, GOOD, GOOD);

    await screen.findByRole('heading', { name: 'Your password is set' });
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByLabelText('Email')).toBeInTheDocument();
    expect(sent).toEqual({ token: 'one-time-token', password: GOOD });
  });

  it('notices a typing mistake before it uses up the link', async () => {
    const calls = fakeApi({});
    const { user } = renderApp({ path: PATH });
    await choose(user, GOOD, 'a long passwort');
    expect(screen.getByLabelText('Repeat the password')).toHaveAccessibleDescription(
      'The two passwords are not the same',
    );
    expect(calls).toEqual([]);
  });

  it('says when the link no longer works', async () => {
    fakeApi({
      'POST /api/auth/set-password': () =>
        failure(422, 'invalid_input', 'This link has expired or was used before'),
    });
    const { user } = renderApp({ path: PATH });
    await choose(user, GOOD, GOOD);
    expect(await screen.findByRole('alert')).toHaveTextContent('expired or was used before');
  });

  it('explains a link without a token', async () => {
    fakeApi({});
    renderApp({ path: '/set-password' });
    expect(await screen.findByText(/This link is not complete/)).toBeInTheDocument();
  });
});
