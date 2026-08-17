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

Rates are between 0 and 1. All of them are 0 by default. `GET /health` and the
control API never fail on purpose.

- **Order.** The rate limit comes first, then timeouts, then errors. They apply to
  every call, whether the request is valid or not.
- **Timeouts.** Half of the calls that are never answered did their work first. The
  caller cannot know which half.
- **Errors.** A call that fails with a server error did nothing here. Do not count on
  that with a real carrier: treat a server error on a write like a timeout.
- **Seed.** The same seed and the same calls in the same order fail in the same
  places. Calls and events draw from separate numbers, so an extra poll does not
  change which events are repeated. Tracking numbers and event ids ignore the seed:
  a restarted carrier must not repeat numbers that are already in our database.
- **Out of order.** An event is held back until the parcel has a newer one, or for 5
  seconds when nothing follows.

## Control API

```
GET  /__control/state       current settings, counters and parcels
PUT  /__control/failures    change settings (partial). Giving a seed starts it again
POST /__control/advance     { "trackingNumber": "...", "to": "DELIVERED" }  move a parcel along
POST /__control/reset       settings back to the start, no parcels, no waiting webhooks
```

`advance` moves a parcel through every step up to `to`, producing the events that
a real carrier would. Webhook carriers send them. Tidewater keeps them for the
next poll.

- `trackingNumber` is the carrier's own number and `to` one of its own statuses,
  from the table on its page.
- A failed attempt or damage sends the parcel back to the depot near the receiver.
  Advance it again to go on from there. Lost and delivered parcels do not move.
- The steps are spread over the time since the last event, so the last one happens
  now. Events of one parcel are at least a second apart. A parcel that is delivered
  right after booking therefore ends a few seconds in the future.

To try a bad day by hand:

```bash
curl -X PUT localhost:4701/__control/failures -d '{ "errorRate": 0.3, "duplicateEventRate": 0.5 }'
```

To start with one, add the `FAIL_*` variables to the carrier in `docker-compose.yml`.

## How Haulboard calls them

Each carrier has an adapter in `apps/api/src/modules/carriers`. All adapters have the
same methods and raise the same four errors, see
[ADR 0005](../adr/0005-carrier-adapters.md). They send their calls through
`CarrierHttpClient`, which looks after the rest:

- 5 seconds for one try, and at most 3 tries in 20 seconds. Rates get 3 seconds and at
  most 8 in total, because somebody is waiting for them.
- A longer `Retry-After` goes back to the caller as `retryAfterMs`. Until then, no other
  call goes to this carrier either. We never wait more than 15 minutes, whatever the
  carrier says.
- After 5 failures in a row, no calls for 30 seconds. Then one call may try. The API
  and the worker count separately.
- A refused login counts as an outage and not as a rejection. The same call works once
  the login is right. It is not repeated: `retryAfterMs` says 5 minutes, because some
  carriers lock an account after a few wrong logins.
- One row in `carrier_calls` for every try.

The client cannot know what is safe to repeat, so every call has to say it in
`canRepeat`. When an error has `mayHaveWorked`, the carrier may have done the work all
the same: repeat the call with the same reference, and do not start over with a new one.

## How we get labels

The code is in `apps/api/src/modules/carriers/labels`. When a shipment is booked or
cancelled, or its legs are replaced, each of its legs gets a job in `carrier-labels`. The
job does not know what happened. It looks at the leg and does what is missing: a label for
a leg on its way, and no label for a cancelled one. So jobs can come twice or late.

1. `createLabel`, with the reference of the leg, such as `SHP-00012345-1`.
2. The tracking number is saved, before anything else can go wrong.
3. `fetchLabel`. If the document is not there yet, a new job looks again after 5 seconds,
   then 10, and so on, for about 25 minutes.
4. The document is saved and `label.ready` published. People who may see the shipment
   download it from `/api/shipments/:id/legs/:legId/label`.

An outage is tried again for a little over an hour. After that, or when the carrier
refuses, `label.failed` is published and a dispatcher has to look at it. The words of the
carrier are in `carrier_labels.last_error`.

Three things keep us from paying twice:

- **A lost answer.** `asked_at` is set while the carrier may have a booking whose number we
  do not know. The next job repeats the call with the same reference and gets the first
  booking back. After a cancellation it does the same, to learn which number to void.
- **An old question.** Pronghorn forgets references after 24 hours. When `asked_at` is
  older than 20 hours, the job stops, and somebody has to ask the carrier.
- **Two jobs at once.** A job claims the label for 3 minutes in `claimed_until`. Otherwise
  a slow purchase could reach the carrier after the void of the same leg.

## How webhooks come in

Carriers send webhooks to `/webhooks/carriers/<carrier>`. The code is in
`apps/api/src/modules/tracking/inbound`.

1. The controller checks the signature over the bytes, before anything reads them. A
   wrong one gets a `401` and leaves nothing behind but a line in the log.
2. The request is stored in `inbound_webhook_receipts`, and the answer is `202`.
3. A job in `inbound-webhooks` reads the body and calls `TrackingService.record()` for
   each event. An event that we have already is a duplicate, and nothing more happens.
4. `tracking.event_recorded` tells the shipments module, which decides whether the
   status changes. See [the state machine](../shipment-state-machine.md).

One request can bring many events, as with Kestrel. Each of them stands alone: what we can
store is stored, and `error` says how many of the others failed and why.

A webhook can be faster than the job that saves the tracking number. So an unknown
number is tried again for about 20 minutes, and then the receipt is `failed`, with the
reason in `error`. A body that we cannot read fails at once, and so does a batch in which
a scan that we cannot read is the only problem.

To try receipts again, after a bug is fixed for example, set them back. Within five
minutes a sweep gives them a new job. Events that did get through count once.

```sql
UPDATE inbound_webhook_receipts SET status = 'pending'
WHERE status = 'failed' AND received_at > now() - interval '1 day';
```

The sweep takes receipts that are more than 30 minutes old. It also finds the ones whose
job got lost, because we stopped at a bad moment or Redis lost its data.

## How we poll Tidewater

Tidewater sends no webhooks, so the job `carrier-polling` asks every five minutes. The code is
in `apps/api/src/modules/tracking/polling`.

1. The shipments module lists the legs that can still have news: on their way, with a status
   that is less than 60 days old, or delivered in the last two days.
2. The job asks for 50 of them at a time, which is one call. `since` is the time of the last
   poll, minus 15 minutes because clocks differ. A leg that we never asked about gets all of
   its events. The adapter turns the times into local time in Chicago and back.
3. The events of a leg are stored in one transaction. The ones that we have already do
   nothing.
4. In the same transaction, the leg takes the status of the last new event in the answer, with
   the time of the poll. The poller sets it itself through `ShipmentStatusService`, so there is
   no `tracking.event_recorded`.
5. The time of the poll is saved in `tracking_polls`, one row for each leg.

When a call fails, the job goes on with the next 50 legs. A leg whose events cannot be saved
does not hold up the others either. The job fails in the end, so that it shows, and the next
round asks for the same events again. It starts with the legs that have waited longest.

The job stops at once when more calls cannot help:

- **Tidewater says that we ask too much.** A job named `resume` goes on after one minute, and
  then after two. The count starts again when a call works. A pause that would end after the
  start of the next round is left out. None of this makes the job fail.
- **Our client does not call for now**, because Tidewater keeps failing. The job goes on in
  the same way, without the legs that have failed already.
- **Tidewater refuses our login.** Trying again for every 50 legs could lock the account, so
  that waits for the next round.

An event that the adapter cannot read is only a line in the log. To get it after a bug is
fixed, delete the row of the leg. The next poll then asks for all of its events once more.

```sql
DELETE FROM tracking_polls WHERE leg_id = '…';
```

## In tests

Every carrier is also a package that starts the real mock inside the test process,
on a free port: `startPronghorn`, `startTidewater` and `startKestrel`.

```ts
import { startPronghorn } from '@haulboard/carrier-pronghorn';

const pronghorn = await startPronghorn({
  failures: { timeoutRate: 1 },
  webhooks: { retryDelaysMs: [] }, // no retries, so a refused webhook does not stall flush()
});
// Point the adapter at pronghorn.url, then:
pronghorn.control.setFailures({ timeoutRate: 0 });
pronghorn.control.sendWebhooksTo(`${apiUrl}/webhooks/carriers/pronghorn`);
pronghorn.control.advance(trackingNumber, 'DELIVERED');
await pronghorn.control.flush(); // every webhook is delivered or given up
await pronghorn.close();
```

`control` has the same actions as the HTTP API, and `now` in the options replaces the
carrier's clock. When no webhook seems to arrive, look at
`control.state().counters.webhooksFailed`: it counts the ones that got anything but a
2xx. With the normal retries, `flush()` can take a minute to give up.
