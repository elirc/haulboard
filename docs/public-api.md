# Public API

The systems of our customers read their shipments under `/public/v1`. The web app has its
own API under `/api`, which can change with every release. Nobody outside should use it.

In development, the public API is at `http://localhost:3400/public/v1`.

## Keys

Somebody with a login for the account creates a key with `POST /api/api-keys`. A page for
it in the web app will follow. We show the whole key in that answer only. After that, the
list shows its name, its last four characters and when it was last used. Send it with every
request:

```bash
curl http://localhost:3400/public/v1/shipments -H "Authorization: Bearer $HAULBOARD_KEY"
```

| Scope | Allows |
| --- | --- |
| `read` | Everything on this page |
| `write` | Nothing yet. It is for creating shipments, and does not include `read` |

- **A key belongs to the account**, not to the person who created it. It goes on working
  when that person leaves. If they knew the key, replace it.
- **Replacing a key without a break:** create a second one, switch your system over, wait
  until the first is no longer used, and revoke it. An account can have 10 keys at a time.
- **A key that leaked:** revoke it first. It stops working with the next request. Our
  admins can do that too, but they cannot create keys.
- **Keep keys on a server.** Everybody can read what is in a web page or an app.
- An account that is suspended can still read.

## Endpoints

### `GET /public/v1/shipments`

Newest first. All parameters are optional.

| Parameter | Meaning |
| --- | --- |
| `status` | One status, such as `in_transit` |
| `q` | Part of our reference (`SHP-00012345`) or of your own |
| `createdFrom`, `createdTo` | Times with an offset, such as `2026-07-14T00:00:00Z`. The first is included, the second is not |
| `limit` | 1 to 100, normally 25 |
| `cursor` | The `nextCursor` of the page before |

```json
{
  "items": [
    {
      "id": "5f6c3c1e-3c53-4a53-9d0c-0b2f0f0a7d10",
      "reference": "SHP-00012345",
      "customerRef": "PO-7781",
      "status": "in_transit",
      "statusSince": "2026-07-14T09:31:07.000Z",
      "serviceLevel": "standard",
      "origin": {
        "name": "Fernwood Kitchenware",
        "line1": "12 Mill Road",
        "line2": null,
        "city": "Chicago",
        "region": "IL",
        "postalCode": "60607",
        "country": "US",
        "phone": null
      },
      "destination": { "…": "the same fields" },
      "promisedAt": "2026-07-17T22:00:00.000Z",
      "estimatedAt": null,
      "deliveredAt": null,
      "createdAt": "2026-07-13T15:02:44.000Z"
    }
  ],
  "nextCursor": "MjAyNi0wNy0xM1QxNTowMjo0NC4wMDBafDVmNmM…"
}
```

| Date | Meaning |
| --- | --- |
| `promisedAt` | What the carrier promised at the booking. `null` until then |
| `estimatedAt` | When it will probably arrive, from what similar shipments took. It can change with every status, and it can pass when a shipment is late. `null` when we cannot tell: before the booking, during an `exception`, after a failed attempt until the next one, after the end, or when we know too few similar shipments. Use `promisedAt` then |
| `deliveredAt` | When it arrived. `null` until then |

`nextCursor` is `null` on the last page. Use a cursor as it is, together with the same
filters. New shipments do not move the pages that follow.

### `GET /public/v1/shipments/:id`

One shipment by its `id`. The same fields as in the list, and:

| Field | Meaning |
| --- | --- |
| `bookedAt` | `null` until it is booked |
| `price` | `{ "amountCents": 1840, "currency": "USD" }`, or `null` until it is booked |
| `legs` | In travel order: `carrier` (`id`, `name`), `service`, `trackingNumber`, `status` |
| `parcels` | `id`, `weightGrams`, `lengthMm`, `widthMm`, `heightMm`, `description` |
| `history` | Every status so far: `status`, `occurredAt`, `reason` |

The statuses are explained in [the state machine](shipment-state-machine.md). The history is
in the order in which we heard about it, so `occurredAt` can go back in time.

## Limits

Each key has 120 requests a minute. The minute starts with the first request. Every answer
to a valid key says where it stands:

| Header | Meaning |
| --- | --- |
| `RateLimit-Limit` | Requests in one minute |
| `RateLimit-Remaining` | How many are left |
| `RateLimit-Reset` | Seconds until counting starts again |
| `Retry-After` | Only with a `429`: how many seconds to wait |

A request that is refused with a `429` does not count, so waiting always helps. Other
refusals do count.

## Errors

```json
{
  "error": {
    "code": "not_found",
    "message": "Shipment not found",
    "requestId": "req_1f0c9a7be2d44310"
  }
}
```

Decide by the HTTP status and `code`. The `message` is for people and can change. Tell us the
`requestId` when you need help. It is in the header `X-Request-Id` as well.

| Status | `code` | What to do |
| --- | --- | --- |
| 401 | `unauthorized` | The key is missing, unknown or revoked. Do not repeat the request |
| 403 | `forbidden` | The key does not have the scope |
| 404 | `not_found` | There is no such shipment in your account |
| 422 | `invalid_input` | A parameter is wrong or unknown. `details` says which |
| 429 | `rate_limited` | Wait for `Retry-After`, then repeat |
| 5xx | | Our problem. Repeat, and wait longer each time |

Unknown parameters are refused. Otherwise a typo in a filter would return every shipment.

## Versions

The version is in the path. **We change `v1` only in ways that a careful client does not
notice.** Without notice, we may add:

- endpoints, optional parameters and response headers;
- fields in an answer;
- values of `status`, `serviceLevel`, `carrier.id` and error `code`.

So a client ignores fields that it does not know, and has an answer to a status that it has
never seen.

Everything else is a new version: removing or renaming a field, another type or meaning,
`null` where there was always a value, a stricter check, another order, or a lower limit.
Then `v2` starts next to `v1`:

1. Both work, and `v1` goes on for at least 12 months.
2. From the day we set the end of `v1`, its answers carry it in the `Deprecation` and
   `Sunset` headers, and we write to every customer whose keys still use it.
3. After that day, `v1` answers `410`.

### For us

- The shapes of `v1` are in `packages/contracts/src/public-v1.ts`, apart from the types of
  the web app, with lists of statuses and service levels of their own. `shipment-v1.ts` in
  `modules/public-api/v1` translates field by field. Renaming something inside must not
  reach a customer, and a new status does not compile until somebody decides what `v1`
  calls it.
- `shipments-v1.int-spec.ts` compares whole answers. A new field means a new line there. When
  a line has to be changed or removed, it is a new version.
- A new route needs `@ApiKeyAuth('read')` or `@ApiKeyAuth('write')` on the method. The guard
  sets the same `AuthContext` as a session, with the role `customer`, so the services check
  the account as usual.
