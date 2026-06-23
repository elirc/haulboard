# Kestrel Courier

JSON-RPC 2.0 at `POST http://localhost:4703/rpc`.

## Tokens

`POST /oauth/token` with `grant_type=client_credentials`, `client_id` and
`client_secret` as a form. Answer: `{ "access_token": "…", "expires_in": 900 }`.
Send it as a bearer token. An expired token gives error `-32001`; get a new one
and repeat the call once. Kestrel allows 10 token requests a minute, so keep the
token and share it.

## Methods

| Method | Params | Result |
| --- | --- | --- |
| `rates.list` | `from`, `to`, `parcels` | `[{ "product": "SAMEDAY", "price": "18.40", "currency": "USD", "etaHours": 6 }]` |
| `parcels.create` | `product`, `from`, `to`, `parcels`, `clientRef` | `{ "parcelRef": "KC-7F3K9Q", "state": "REGISTERED" }` |
| `parcels.find` | `clientRef` | the same as `parcels.create`, or `null` when nothing matches |
| `parcels.label` | `parcelRef` | `{ "format": "PDF", "content": "<base64>" }` |
| `parcels.cancel` | `parcelRef` | `{ "state": "CANCELLED" }` |
| `parcels.track` | `parcelRef` | `{ "scans": [ … ] }` |

`parcels.create` does not remember `clientRef`. Calling it twice creates two
parcels, so check with `parcels.find` (`clientRef`) before repeating a call that
timed out.

## Webhooks

A batch of 1 to 100 scans:

```json
{
  "batch": "b_20260714_0031",
  "scans": [
    { "parcelRef": "KC-7F3K9Q", "code": "OFD", "ts": 1784034300, "place": "Denver CO" }
  ]
}
```

- `X-Kestrel-Digest: sha256=<base64 hmac-sha256 of the raw body>`.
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
| Bad request | `-32602`. Do not retry |
| Duplicate event | The same scan again, in the same batch or a later one |
| Out of order | A scan with an earlier `ts` arrives in a later batch |
