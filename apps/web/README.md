# Web app

React 19, Vite, React Router and TanStack Query, with plain CSS. It serves
customers and staff on a laptop and drivers on a phone.

```bash
pnpm --filter @haulboard/web dev    # http://localhost:5400, needs the API on port 3400
pnpm --filter @haulboard/web test
```

Open it as `localhost`, not `127.0.0.1`: the API only accepts writes from the
origin in `WEB_ORIGIN`. Set `API_URL` to use an API somewhere else.

## Structure

| Path                     | What is in it                                                        |
| ------------------------ | -------------------------------------------------------------------- |
| `src/features/<domain>/` | Pages, one folder per domain. This is where most work happens        |
| `src/app/sections.ts`    | The list of all sections. The navigation and the routes come from it |
| `src/app/`               | Routes, the shell around every page, the driver's phone layout       |
| `src/session/`           | Sign-in, the current user, `RequireSession` and `RequireRole`        |
| `src/api/`               | The `api` client, its errors, `useCursorList`                        |
| `src/components/`        | Shared components                                                    |
| `src/format.ts`          | How we write dates, weights, sizes and money                         |
| `src/styles/`            | Design tokens and base styles                                        |
| `test/`                  | `renderApp` and `fakeApi` for tests                                  |

A feature may use everything outside `features/`, but not another feature. If two
features need the same thing, move it to `components/` or `api/`.

## Add a page

1. Write the page in `src/features/<domain>/`:

   ```tsx
   export function ShipmentsPage() {
     const [status, setStatus] = useState('');
     const list = useCursorList<ShipmentSummary>('/api/shipments', { status });

     return (
       <>
         <PageHeader title="Shipments" actions={<ButtonLink to="new">New shipment</ButtonLink>} />
         {list.isPending && <Loading />}
         {list.error && <ErrorState error={list.error} onRetry={list.retry} />}
         {!list.isPending && !list.error && (
           <>
             <Table caption="Shipments" columns={columns} rows={list.items} ... />
             <LoadMore {...list} />
           </>
         )}
       </>
     );
   }
   ```

   The page goes straight into `<main>`, which puts the gaps between its parts.

2. Describe the section in `src/features/<domain>/sections.ts`:

   ```ts
   export const shipmentSections: Section[] = [
     {
       path: 'shipments',
       label: 'Shipments',
       group: 'Shipping',
       roles: ['customer', 'dispatcher', 'billing'],
       routes: [
         {
           index: true,
           lazy: async () => ({ Component: (await import('./ShipmentsPage')).ShipmentsPage }),
         },
         {
           path: ':id',
           lazy: async () => ({ Component: (await import('./ShipmentPage')).ShipmentPage }),
         },
       ],
     },
   ];
   ```

3. Add `...shipmentSections` to `src/app/sections.ts`.

A section about the person's own account or route gets `personal: true`, which hides it
from admins.

A page that works without a login is not a section. Put its route next to `track/:token` in
`src/app/routes.tsx` and use `EntryPage` as its frame.

The link shows up for the roles you listed, and other roles get an explanation if
they type the address. Admins see everything. This is a help for people, not
protection: the API checks every request. For a page that fewer roles may open
than its section, put `element: <RequireRole roles={[...]} />` on a parent route.

Page addresses cannot start with `/api/`, `/public/` or `/webhooks/`. Those go to
the API, so the page for customer webhooks belongs under `/settings/webhooks`.

## Talk to the API

- Read with `useQuery` and `api.get`. Use the path and the filters as the query
  key: `['/api/shipments', id]`. Pass on the `signal`.
- Read lists with `useCursorList` and `LoadMore`. Billing has page numbers instead: use
  `usePagedList` and `Pager` there. The type in the contract says which one it is, `Page`
  or `OffsetPage`.
- Keep the filters of a list in the address, with `useUrlFilters` and `FilterBar`. See
  `src/features/customers/CustomersPage.tsx`.
- Write with `useMutation` and `api.post`, then invalidate what changed:
  `queryClient.invalidateQueries({ queryKey: ['/api/shipments'] })`.
- Every failure is a `RequestError` with `status`, `code`, `message` and
  `requestId`. `fieldErrors(error)` gives the messages by field name.
- A 401 needs no code in your page. The app checks the session, asks people to
  sign in and brings the same person back. What they had typed is lost.
- Reads are tried again after a lost connection or a 5xx, but not after a timeout.
  Writes never are, unless the API does them only once however often it is asked. Then pass
  a `retry` to `useMutation` and `repeatable: true` to `api.post`, as in
  `src/features/driver/driver-day.ts`. Give writes that can wait for a connection the
  `scope` from `inOrder`, so that they go out before the person signs out.
- Do not poll on warehouse and driver pages. Every request counts as activity, and
  a forgotten device would stay signed in.

## Components

| Component                  | Use it for                                                                                                                                            |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PageHeader`               | The first thing on every page. Sets the title of the browser tab                                                                                      |
| `Card`                     | A group of facts or fields. Not around a table, which has its own border                                                                              |
| `Table`                    | Any list. The first column names the row and links to its page. A phone shows about three columns, so put the status early and mark extras `wideOnly` |
| `LoadMore`                 | Under a table that has more rows: `<LoadMore {...list} />`                                                                                            |
| `Pager`                    | Under a table that has page numbers: `<Pager {...list} label="invoices" onPage={...} />`                                                              |
| `TextField`, `SelectField` | Every field. They connect the label, the hint and the error                                                                                           |
| `Field`                    | The same around a control without a component of its own, such as a file                                                                              |
| `Button`                   | Something happens here. One `primary` per page, `danger` for what cannot be undone                                                                    |
| `ButtonLink`               | Goes to another page, but matters as much as a button                                                                                                 |
| `StatusBadge`              | The status of a shipment or a leg                                                                                                                     |
| `Badge`                    | The state of anything else: invoices, orders, webhook deliveries                                                                                      |
| `Facts`                    | Names and values, such as the details of a shipment                                                                                                   |
| `AddressLines`, `DateTime` | A whole address, a moment in the time zone of the device                                                                                              |
| `FilterBar`                | The filters above a list, together with `useUrlFilters`                                                                                               |
| `FormError`                | Why the API refused a form                                                                                                                            |
| `Dialog`                   | A question or a short form before going on. Render it only while it is open                                                                           |
| `useToast`                 | Confirms something that worked. An error goes next to what failed                                                                                     |
| `Loading`                  | The first load of a page or a card                                                                                                                    |
| `ErrorState`               | Something could not be loaded. Shows the request id                                                                                                   |
| `EmptyState`               | No rows, or nothing to show yet. Say what to do next                                                                                                  |

## Forms

Copy `src/features/customers/AddressDialog.tsx`. Fields are uncontrolled, with a `name`
and a `defaultValue`, and the form is read when it is sent.

- Let the browser check the simple things: `required`, `minLength`, `maxLength`, `type`.
- The API checks everything again. Put `<FormError error={mutation.error} />` at the top
  and `fieldErrors(mutation.error).city` on the field.
- Give the button `busy={mutation.isPending}`, so that nobody sends the form twice. In a
  dialog, give it to the `Dialog` as well, so that people see how it ends.
- Reload what the form changes in `onSettled` and not in `onSuccess`. After a timeout,
  people look at the list to see whether it was saved.

## Looking at the screens

`e2e/` clicks through the running app in your own Chrome, at the size of a laptop and of a
phone, and keeps a picture of every screen:

```bash
docker compose up --build --detach --wait
pnpm --filter @haulboard/e2e run e2e
```

The pictures are in `e2e/test-results/screens`. CI does the same for every pull request and
keeps them as the artifact `screens`. When you build a page, add it to
`e2e/tests/screens.spec.ts`.

## Styles

Each component or page has its own `Name.module.css`. Take colours, sizes and
spaces from `src/styles/tokens.css`; do not write new values in a component. The
accent colour marks what people can act on and where they are, and nothing else.
Controls and table rows grow by themselves on touch screens and in the driver
layout, because `--control` and `--row` change there.

## Tests

`renderApp({ path, sections })` starts the whole app at an address. `fakeApi`
answers for the API and `fakeAuth(person('dispatcher'))` signs somebody in. Look
for things the way people do, by role, label and text. See
`src/session/session.spec.tsx`.
