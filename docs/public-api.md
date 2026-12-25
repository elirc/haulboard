# Public API

The systems of our customers read, create and cancel their shipments under `/public/v1`. The web app has its
own API under `/api`, which can change with every release. Nobody outside should use it.

In development, the public API is at `http://localhost:3400/public/v1`. A description for
machines is at `/public/v1/openapi.json` (OpenAPI 3.1). It needs no key, and tools can make a
client from it.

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
| `read` | The list, and one shipment |
| `write` | Creating and cancelling shipments. It does not include `read`, but the answer to a write shows the shipment |

- **A key belongs to the account**, not to the person who created it. It goes on working
  when that person leaves. If they knew the key, replace it.
- **Replacing a key without a break:** create a second one, switch your system over, wait
  until the first is no longer used, and revoke it. An account can have 10 keys at a time.
- **A key that leaked:** revoke it first. It stops working with the next request. Our
  admins can do that too, but they cannot create keys.
- **Keep keys on a server.** Everybody can read what is in a web page or an app.
- An account that is suspended can still read and cancel, but it cannot create shipments.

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

### `POST /public/v1/shipments`

Creates a shipment. It needs an [`Idempotency-Key`](#repeating-a-request).

```bash
curl http://localhost:3400/public/v1/shipments \
  -H "Authorization: Bearer $HAULBOARD_KEY" \
  -H "Idempotency-Key: 0b9d7c52-5f0e-4c1b-9a58-6f0f6f1d2c11" \
  -H "Content-Type: application/json" \
  -d '{
    "customerRef": "PO-7781",
    "origin": {
      "name": "Fernwood Kitchenware", "line1": "12 Mill Road",
      "city": "Chicago", "region": "IL", "postalCode": "60607", "country": "US"
    },
    "destination": {
      "name": "Quillon Books", "line1": "4 Station Street",
      "city": "Denver", "region": "CO", "postalCode": "80202", "country": "US"
    },
    "parcels": [{ "weightGrams": 1200, "lengthMm": 300, "widthMm": 200, "heightMm": 100 }]
  }'
```

| Field | Meaning |
| --- | --- |
| `origin`, `destination` | `line2` and `phone` can be left out. `country` is two capital letters |
| `parcels` | 1 to 50. Whole grams and millimetres. `description` can be left out, but [use it](#which-parcel-is-which) when you send several |
| `serviceLevel` | `economy`, `standard`, `express` or `same_day`, normally `standard` |
| `customerRef` | Your own number, such as a purchase order. Can be left out |

The answer is a `201` with the same fields as `GET /public/v1/shipments/:id`. The shipment
starts as `created`. It has no price and no carrier until somebody books it in the web app.

#### Which parcel is which

**The order of `parcels` in an answer means nothing**, and it is usually not the order of your
request. To keep our `id` next to your own box, put your number for the box in `description`
and look for that.

### `POST /public/v1/shipments/:id/cancel`

Cancels a shipment that was not picked up yet. The body can be left out, or have a `reason`,
which then appears in the history. A body that is not JSON is refused. The answer is a `200`
with the shipment. When it is cancelled already, the answer is the same, so you can repeat this
request without a key.

Once the label is bought, cancelling costs a fee.

## Repeating a request

When an answer gets lost, you cannot know whether the shipment was created. So send a new
`Idempotency-Key` with every new shipment, and **the same key when you repeat the request**.
A UUID is a good key. It can have up to 100 letters, digits and signs, without spaces.

- **The same key and the same request** give the first answer again, even when the shipment
  has changed since. Nothing is created twice, also when both requests arrive together.
- **The same key with another request** is a `409` with `idempotency_key_reused`.
- **A request that failed** does not use up its key. Repeat it with the same one.
- A key belongs to the account and not to the API key, so you can change the API key in
  between.
- We remember a key for 7 days. After that, it creates a new shipment.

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
| 400, 413 | `invalid_body` | The body is not valid JSON, or has more than 1 MB. Do not repeat it as it is |
| 401 | `unauthorized` | The key is missing, unknown or revoked. Do not repeat the request |
| 403 | `forbidden` | The key does not have the scope |
| 404 | `not_found` | There is no such shipment in your account |
| 409 | `idempotency_key_reused` | The key belongs to another request. Take a new one for a new shipment |
| 409 | `invalid_transition` | It is too late to cancel this shipment |
| 409 | `customer_not_active` | The account is suspended. Contact us |
| 422 | `invalid_input` | A parameter, a field or a header is wrong, missing or unknown. `details` says which |
| 429 | `rate_limited` | Wait for `Retry-After`, then repeat |
| 5xx | | Our problem. Repeat, and wait longer each time |

Unknown parameters and fields are refused. Otherwise a typo in a filter would return every
shipment, and a typo in a field would be lost without a word.

## Versions

The version is in the path. **We change `v1` only in ways that a careful client does not
notice.** Without notice, we may add:

- endpoints, optional parameters and fields, and response headers;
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
- `openapi-v1.ts` describes every route, with the same zod schemas that check the requests.
  `openapi-v1.int-spec.ts` fails when a route is missing there, or when an answer does not fit.
- A new route needs `@ApiKeyAuth('read')` or `@ApiKeyAuth('write')` on the method. The guard
  sets the same `AuthContext` as a session, with the role `customer`, so the services check
  the account as usual.
- A route that creates something runs its work in `IdempotencyService.once()`. The key, the
  work and the answer are one transaction, so `work` must not call another system.
