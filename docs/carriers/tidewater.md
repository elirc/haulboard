# Tidewater Freight

XML over a single endpoint: `POST http://localhost:4702/gateway`, HTTP basic
auth, `Content-Type: application/xml`. The root element names the operation.

**Every answer is HTTP 200, including failures.** Look for a `Fault` element.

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

```xml
<BookingRequest reference="SHP-00012345" rateCode="LTL-STD">…</BookingRequest>
<BookingResponse><ProNumber>TW-5550012345</ProNumber><Label status="PENDING"/></BookingResponse>
```

The label is not ready at booking. Ask again after a few seconds:

```xml
<LabelRequest><ProNumber>TW-5550012345</ProNumber></LabelRequest>
<LabelResponse status="READY"><Url>http://…/labels/TW-5550012345.pdf</Url></LabelResponse>
```

Booking the same `reference` twice returns the first pro number.
`<CancelRequest>` with a pro number cancels a booking that has not been picked up.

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
- Events come in no particular order.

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
| Duplicate event | The same event listed twice, or again in a later poll with the same `id` |
| Out of order | An event with an old `at` appears in a later poll |
