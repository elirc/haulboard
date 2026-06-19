# Mock carriers

Haulboard talks to three fictional carriers. Each is a small service in Docker
Compose with its own API style, so that each adapter solves a different problem.

| | [Pronghorn Express](pronghorn.md) | [Tidewater Freight](tidewater.md) | [Kestrel Courier](kestrel.md) |
| --- | --- | --- | --- |
| Port | 4701 | 4702 | 4703 |
| Style | REST, JSON | XML, one endpoint | JSON-RPC 2.0 |
| Auth | API key header | HTTP basic | OAuth client credentials |
| Tracking | signed webhooks, one event each | polling only | signed webhooks, in batches |
| Labels | returned at once | ready later, needs polling | separate call, base64 |
| Money | integer cents | decimal with currency attribute | decimal string |
| Time | ISO 8601, UTC | local time, `America/Chicago` | epoch seconds |
| Rate limit answer | `429` and `Retry-After` | `200` with a `Fault` | JSON-RPC error `-32029` |

## Failure modes

Every carrier reads the same settings, from the environment at start and from the
control API while it runs. The control API is for development and tests only.

| Setting | Environment variable | Meaning |
| --- | --- | --- |
| `latencyMs` | `FAIL_LATENCY_MS` | Added to every answer |
| `timeoutRate` | `FAIL_TIMEOUT_RATE` | Share of calls that are accepted and never answered |
| `errorRate` | `FAIL_ERROR_RATE` | Share of calls that fail with the carrier's own server error |
| `rateLimitPerMinute` | `FAIL_RATE_LIMIT` | Calls allowed per minute. `0` means no limit |
| `duplicateEventRate` | `FAIL_DUPLICATE_EVENTS` | Share of tracking events sent twice |
| `outOfOrderRate` | `FAIL_OUT_OF_ORDER` | Share of tracking events held back and sent after the next one |
| `seed` | `FAIL_SEED` | Seed for the random numbers, so a run can be repeated |

Rates are between 0 and 1. All of them are 0 by default.

```
GET  /__control/state       current settings and counters
PUT  /__control/failures    change settings (partial)
POST /__control/advance     { "trackingNumber": "...", "to": "DELIVERED" }  move a parcel along
POST /__control/reset       settings and parcels back to the start
```

`advance` moves a parcel through every step up to `to`, producing the events that
a real carrier would. Webhook carriers send them. Tidewater keeps them for the
next poll.
