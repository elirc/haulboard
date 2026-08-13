import type { RouteObject } from 'react-router';
import { Loading } from '../components';
import { HomePage } from '../features/home/HomePage';
import { RequireRole } from '../session/RequireRole';
import { RequireSession } from '../session/RequireSession';
import { SetPasswordPage } from '../session/SetPasswordPage';
import { SignInPage } from '../session/SignInPage';
import { CrashPage } from './CrashPage';
import { NotFoundPage } from './NotFoundPage';
import type { Section } from './section';
import { Shell } from './Shell';

export function createRoutes(sections: readonly Section[]): RouteObject[] {
  return [
    {
      errorElement: <CrashPage />,
      hydrateFallbackElement: <Loading />,
      children: [
        { path: 'sign-in', element: <SignInPage /> },
        { path: 'set-password', element: <SetPasswordPage /> },
        {
          path: 'track/:token',
          lazy: async () => ({
            Component: (await import('../features/tracking/TrackPage')).TrackPage,
          }),
        },
        {
          element: <RequireSession />,
          children: [
            {
              element: <Shell sections={sections} />,
              children: [
                {
                  // A page that crashes leaves the navigation in place.
                  errorElement: <CrashPage />,
                  children: [
                    { index: true, element: <HomePage sections={sections} /> },
                    ...sections.map(({ path, roles, personal, routes }) => ({
                      path,
                      element: <RequireRole roles={roles} personal={personal} />,
                      children: routes,
                    })),
                    { path: '*', element: <NotFoundPage /> },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ];
}
