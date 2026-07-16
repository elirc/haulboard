# Tidewater Freight

XML over a single endpoint: `POST http://localhost:4702/gateway`, HTTP basic
auth, `Content-Type: application/xml`. The root element names the operation.

**Every answer is HTTP 200, including failures.** Look for a `Fault` element. This
includes label downloads: check that the `Content-Type` is `application/pdf`.

## Operations

```xml
<RateRequest>
  <Origin zip="60607" country="US"/>
  <Destination zip="80202" country="US"/>
  <Handling><Unit weightKg="240.5" lengthCm="120" widthCm="80" heightCm="100"/></Handling>
</RateRequest>

<RateResponse>
  <Rate code="LTL-STD" days="5"><Total currency="USD">184.20</Total></Rate>
  <Rate code="LTL-PRI" days="3"><Total currency="USD">251.75</Total></Rate>
</RateResponse>
```

We sell `LTL-STD` as `economy` and `LTL-PRI` as `standard`.

```xml
<BookingRequest reference="SHP-00012345-1" rateCode="LTL-STD">
  <!-- Origin, Destination and Handling, as in RateRequest -->
</BookingRequest>
<BookingResponse><ProNumber>TW-5550012345</ProNumber><Label status="PENDING"/></BookingResponse>
```

The label is not ready at booking. Ask again after a few seconds:

```xml
<LabelRequest><ProNumber>TW-5550012345</ProNumber></LabelRequest>
<LabelResponse status="READY"><Url>http://…/labels/TW-5550012345.pdf</Url></LabelResponse>
```

The status is `PENDING`, `READY` or `CANCELLED`, and only `READY` comes with a `Url`.
The download needs the same basic auth. Its host is always the host of the gateway:
check that before you send the password there.

Booking the same `reference` twice returns the first pro number, with the label
status it has now. That is also true after a cancellation. **`CANCELLED` in a
`BookingResponse` means that this reference is used up and nothing was booked.** Treat
it as a rejection, and book again with a new reference.

```xml
<CancelRequest><ProNumber>TW-5550012345</ProNumber></CancelRequest>
<CancelResponse status="CANCELLED"/>
```

This cancels a booking that has not been picked up. Cancelling twice is fine.

## Tracking

There are no webhooks. Ask for up to 50 pro numbers at a time:

```xml
<TrackRequest since="2026-07-14 08:00"><ProNumber>TW-5550012345</ProNumber></TrackRequest>

<TrackResponse>
  <Shipment pro="TW-5550012345">
    <Event id="88213" code="AF" at="2026-07-14 13:05" city="Joliet" state="IL"/>
  </Shipment>
</TrackResponse>
```

- `at` and `since` are local time in `America/Chicago`, with no offset. When the
  clocks go back, one hour happens twice. We read it as the first of the two.
- `since` filters by when Tidewater recorded the event, not by `at`. An event
  scanned offline can appear hours later with an old `at`.
- `since` includes its own minute.
- Without `since` the answer has every event.
- `at` has no seconds, so different events can have the same time.
- Events come in no particular order.
- A pro number that Tidewater does not know is left out of the answer.

| Code | Meaning | Haulboard status |
| --- | --- | --- |
| `BK` | Booked | none |
| `AF` | Picked up | `picked_up` |
| `X1`, `X4` | Arrived at, left a terminal | `in_transit` |
| `OD` | Out for delivery | `out_for_delivery` |
| `D1` | Delivered | `delivered` |
| `A3`, `A7`, `CA` | Refused, damaged, appointment missed | `exception` |

## When it fails

| Mode | What you see |
| --- | --- |
| Error | `<Fault code="SYS-500">Host unavailable</Fault>` |
| Rate limit | `<Fault code="THR-001">Too many requests</Fault>`. Wait a full minute |
| Timeout | No answer |
| Bad request | `<Fault code="VAL-…">`. Do not retry |
| Wrong password | `<Fault code="AUT-001">`. Do not retry |
| Duplicate event | The same event listed twice, or again in a later poll with the same `id` |
| Out of order | An event with an old `at` appears in a later poll |

| Fault | Meaning |
| --- | --- |
| `VAL-001` | Not valid XML |
| `VAL-002` | A part is missing or wrong. The text says which |
| `VAL-003` | Unknown operation |
| `VAL-004` | Unknown pro number |
| `VAL-005` | Too late to cancel: the goods have been picked up |
| `VAL-006` | There is no label to download, because it is not ready or was cancelled |
