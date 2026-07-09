# Pronghorn Express

REST and JSON. Base URL `http://localhost:4701/v2`. Every request needs
`X-Pronghorn-Key`.

## Rates

`POST /v2/rates`

```json
{
  "from": { "postalCode": "60607", "country": "US" },
  "to": { "postalCode": "80202", "country": "US" },
  "parcels": [{ "weightGrams": 2400, "lengthMm": 300, "widthMm": 200, "heightMm": 150 }]
}
```

`200`

```json
{
  "quotes": [
    { "service": "GROUND", "amountCents": 1240, "currency": "USD", "transitDays": 4 },
    { "service": "EXPRESS", "amountCents": 2890, "currency": "USD", "transitDays": 1 }
  ]
}
```

We sell `GROUND` as `standard` and `EXPRESS` as `express`.

## Shipments and labels

`POST /v2/shipments` with an `Idempotency-Key` header. The body is the rate request
plus `service` and `reference`. Repeating a key within 24 hours returns the first
answer. If the body is different, the answer is `409` with the code `KEY_REUSED`. A
refused request does not use up its key.

`201 { "trackingNumber": "PX123456789", "labelUrl": "http://…/labels/PX123456789.pdf", "service": "GROUND" }`

`GET {labelUrl}` downloads the PDF. It needs the key as well.

`DELETE /v2/shipments/{trackingNumber}` voids a label. `204`, or `409` once the
parcel has been collected. Voiding twice is fine. A new shipment after a void needs a
new `Idempotency-Key`: the old one still returns the label that was voided.

`GET /v2/shipments/{trackingNumber}/events` returns `{ "events": [ … ] }`, all of
them, oldest first, each one as in the webhook below.

## Webhooks

One request per event:

```json
{
  "eventId": "pxe_01J2Z8",
  "trackingNumber": "PX123456789",
  "status": "OUT_FOR_DELIVERY",
  "sequence": 5,
  "occurredAt": "2026-07-14T13:05:00Z",
  "location": { "city": "Denver", "region": "CO" }
}
```

`X-Pronghorn-Signature: t=<epoch seconds>,v1=<hex hmac-sha256 of "t.body">`.
Reject signatures older than 5 minutes. Anything but a 2xx within 5 seconds is
retried up to 5 times, with the same `eventId`, after 2, 4, 8, 16 and 32 seconds.
After that only the list of events has it.

The first webhook, `LABEL_CREATED`, can arrive before the answer to
`POST /v2/shipments`. A parcel usually has two `IN_TRANSIT` events, one for each
depot.

| Pronghorn status | Haulboard status |
| --- | --- |
| `LABEL_CREATED` | none |
| `COLLECTED` | `picked_up` |
| `IN_TRANSIT` | `in_transit` |
| `OUT_FOR_DELIVERY` | `out_for_delivery` |
| `DELIVERED` | `delivered` |
| `ATTEMPT_FAILED`, `DAMAGED`, `LOST` | `exception` |

## When it fails

| Mode | What you see |
| --- | --- |
| Error | `503 { "error": { "code": "UNAVAILABLE" } }` |
| Rate limit | `429` with `Retry-After` in seconds |
| Timeout | The connection stays open with no answer. A shipment may or may not have been created |
| Bad request | `422 { "error": { "code": "INVALID", "fields": [{ "field": "parcels.0.weightGrams", "message": "…" }] } }`. Do not retry |
| Wrong API key, unknown number, reused `Idempotency-Key` | `401`, `404`, `409`. Do not retry |
| Duplicate event | Same `eventId` and body, new signature time |
| Out of order | A lower `sequence` arrives after a higher one |
