import { render, screen } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router';
import { createQueryClient } from '../src/api/query-client';
import { App } from '../src/app/App';
import { createRoutes } from '../src/app/routes';
import type { Section } from '../src/app/section';

/** The whole app at one address, with the given sections. Set up `fakeApi` first. */
export function renderApp({ path = '/', sections = [] as Section[] } = {}) {
  const queryClient = createQueryClient();
  const defaults = queryClient.getDefaultOptions();
  // Tests that expect an error should not wait for the retries.
  queryClient.setDefaultOptions({
    queries: { ...defaults.queries, retry: false },
    mutations: { ...defaults.mutations, retryDelay: 1 },
  });

  const router = createMemoryRouter(createRoutes(sections), { initialEntries: [path] });
  render(<App router={router} queryClient={queryClient} />);
  return { user: userEvent.setup() };
}

export async function signIn(user: UserEvent) {
  await user.type(await screen.findByLabelText('Email'), 'someone@test.example');
  await user.type(screen.getByLabelText('Password'), 'haulboard-dev');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
}
