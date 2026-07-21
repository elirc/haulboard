# Kestrel Courier

JSON-RPC 2.0 at `POST http://localhost:4703/rpc`.

## Tokens

`POST /oauth/token` with `grant_type=client_credentials`, `client_id` and
`client_secret` as a form. Answer: `{ "access_token": "…", "expires_in": 900 }`.
Send it as a bearer token. An expired token gives error `-32001`; get a new one
and repeat the call once. Kestrel allows 10 token requests a minute, so keep the
token and share it.

This endpoint is plain OAuth, not JSON-RPC. It answers `401` for a wrong secret,
`429` with `Retry-After` for too many requests and `503` when Kestrel is down. Token
requests do not count towards `rateLimitPerMinute`.

## Methods

| Method | Params | Result |
| --- | --- | --- |
| `rates.list` | `from`, `to`, `parcels` | `[{ "product": "SAMEDAY", "price": "18.40", "currency": "USD", "etaHours": 6 }]` |
| `parcels.create` | `product`, `from`, `to`, `parcels`, `clientRef` | `{ "parcelRef": "KC-7F3K9Q", "state": "REGISTERED" }` |
| `parcels.find` | `clientRef` | the same as `parcels.create`, or `null` when nothing matches |
| `parcels.label` | `parcelRef` | `{ "format": "PDF", "content": "<base64>" }` |
| `parcels.cancel` | `parcelRef` | `{ "state": "CANCELLED" }` |
| `parcels.track` | `parcelRef` | `{ "scans": [ … ] }` |

Addresses and parcels look like this:

```json
{
  "from": { "postcode": "60607", "country": "US" },
  "to": { "postcode": "60614", "country": "US" },
  "parcels": [{ "kg": 2.4, "cm": [30, 20, 15] }]
}
```

Kestrel is a regional courier. `SAMEDAY` stays within one region and `NEXTDAY` goes
a little further. An empty list from `rates.list` means that Kestrel does not cover
the route. We sell `SAMEDAY` as `same_day` and `NEXTDAY` as `express`.

`parcels.create` does not remember `clientRef`. Calling it twice creates two
parcels, so check with `parcels.find` (`clientRef`) before repeating a call that
timed out. A parcel can be found from the moment it exists, which is before
`parcels.create` answers. So `null` means that nothing was created, and there is no
need to wait before asking. `parcels.find` ignores cancelled parcels, and returns the
oldest when there are several.

A parcel can be cancelled until it is collected. Cancelling twice is fine. The
states are `REGISTERED`, `MOVING`, `DELIVERED` and `CANCELLED`. `parcels.track`
returns scans as in the webhook below, oldest first.

## Webhooks

A batch of 1 to 100 scans:

```json
{
  "batch": "b_20260714_7F3K9Q",
  "scans": [
    { "parcelRef": "KC-7F3K9Q", "code": "OFD", "ts": 1784034300, "place": "Denver CO" }
  ]
}
```

- `X-Kestrel-Digest: sha256=<base64 hmac-sha256 of the raw body>`.
- Anything but a 2xx within 5 seconds is retried up to 5 times, after 2, 4, 8, 16
  and 32 seconds.
- Scans have **no id**. A scan is identified by `parcelRef`, `code` and `ts`.
- A retried batch may be grouped differently, under a new `batch` name.

| Code | Haulboard status |
| --- | --- |
| `REG` | none |
| `COL` | `picked_up` |
| `HUB` | `in_transit` |
| `OFD` | `out_for_delivery` |
| `DLV` | `delivered` |
| `NDL`, `DMG`, `RTS` | `exception` |

## When it fails

| Mode | What you see |
| --- | --- |
| Error | HTTP 200 with `{ "error": { "code": -32000, "message": "upstream" } }` |
| Rate limit | `{ "error": { "code": -32029, "data": { "retryAfterMs": 2000 } } }` |
| Timeout | No answer |
| Bad request | `-32602`, with `data.fields`. Do not retry |
| Duplicate event | The same scan again, in the same batch or a later one |
| Out of order | A scan with an earlier `ts` arrives in a later batch |

Every answer from `/rpc` has HTTP status 200 and, as JSON-RPC asks, the `jsonrpc` and
`id` of the call. The other error codes, none of which are worth a retry:

| Code | Meaning |
| --- | --- |
| `-32700`, `-32600`, `-32601` | Not JSON, not a JSON-RPC 2.0 call, unknown method |
| `-32004` | Unknown `parcelRef` |
| `-32009` | Not possible any more: cancelling a collected parcel, or the label of a cancelled one |
