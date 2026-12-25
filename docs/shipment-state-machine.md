# Shipment state machine

A shipment has one status. It changes only through `ShipmentStatusService`, which
locks the shipment, checks the table below, writes the history row and records the
domain events in one transaction. It has two ways in, `resume()` for
[a problem that is solved](#exceptions), and `replaceLegs()` for
[another plan](#replacing-legs):

- `transition()` for decisions about the whole shipment: book, cancel, raise an
  exception. It fails with `invalid_transition` when that is not possible.
- `recordLegStatus()` for what happens to a leg: carrier events, stops, labels. The
  shipment then follows its legs. Late and repeated reports are ignored, not refused.

The first history row has no `from` and records the creation.

```mermaid
stateDiagram-v2
  [*] --> created
  created --> booked
  created --> cancelled
  booked --> picked_up
  booked --> cancelled
  booked --> exception
  picked_up --> in_transit
  picked_up --> exception
  in_transit --> out_for_delivery
  in_transit --> exception
  out_for_delivery --> delivered
  out_for_delivery --> in_transit
  out_for_delivery --> exception
  exception --> booked: dispatcher only
  exception --> picked_up
  exception --> in_transit
  exception --> out_for_delivery
  exception --> delivered
  exception --> cancelled
  delivered --> exception: dispatcher only
  delivered --> [*]
  cancelled --> [*]
```

| Status | Meaning | Usually set by |
| --- | --- | --- |
| `created` | Saved, not yet committed to a carrier | customer or dispatcher |
| `booked` | Price accepted, label requested | customer or dispatcher |
| `picked_up` | The first leg has the goods | carrier event or driver |
| `in_transit` | Moving, or waiting between legs | carrier event |
| `out_for_delivery` | On the vehicle for the final stop | carrier event or driver |
| `delivered` | Handed over. Final | carrier event or proof of delivery |
| `exception` | Something needs a person: failed attempt, damage, loss, address problem | carrier event, driver or staff |
| `cancelled` | Stopped before delivery. Final | customer (until pickup) or dispatcher (also from `exception`) |

## Ways to a booking

A shipment is booked with one option of a quote, see `QuotesService`:

- `POST /api/quotes` for a route, and `POST /api/quotes/:id/book` creates the shipment and
  books it in one step.
- `POST /api/shipments/:id/quotes` for a shipment that is still `created`, for example one
  that the warehouse packed. Then `POST /api/quotes/:id/book` books that one.

Before goods leave a warehouse, `ShipmentStatusService.assertCanLeave()` checks that the
shipment is booked, that no leg waits for a dispatcher, and that the first leg has its
label. It keeps the shipment locked, so a cancellation waits until the goods are gone, and
is then judged by the same rules as always.

## Skipped steps

Carriers miss scans. A forward jump, such as `booked` straight to
`out_for_delivery`, is allowed when it comes from a carrier event, a started route
or a completed stop. The history
records the jump and does not invent the missing steps. People cannot skip steps
from the web app.

## Events that arrive late or twice

- Every tracking event is stored with two times: `occurred_at` (what the carrier
  says) and `received_at` (when we heard about it).
- An event is unique by carrier and carrier event key. A repeat is acknowledged
  and ignored.
- Event times are compared per leg, with `shipment_legs.status_occurred_at`. An
  event changes the leg's status if it is later, or if it has the same time and is
  a later step. Any other event only appears in the timeline, in its correct place.
- With the same time, `exception` counts as later than any step except `delivered`, so
  the result does not depend on which event arrives first.
- An event that repeats the leg's status only moves the leg's time forward. Otherwise
  an older `exception` could still come in behind it.
- Until a leg has its first event, any event counts. The time of a booking comes from
  our clock, and Tidewater rounds its times down to the minute.
- `delivered` from a carrier or a driver also clears an `exception`, even when its time
  is older. The goods have arrived, whatever we thought was wrong. The one exception is a
  reopened shipment: a delivery from before the reopening is the one that the dispatcher
  already knew about, so it is ignored. A later one is a new attempt and counts.
- An event more than 15 minutes in the future is recorded and does not change the
  status.
- `delivered` and `cancelled` are final. Only a dispatcher can reopen a delivered
  shipment, by raising an exception.
- Decisions (create, book, cancel, raise an exception, reopen) are in the audit log with
  the person who made them. Reports from carriers and drivers are only in the status
  history, which names their source.

## Exceptions

An `exception` waits for a person. Each time that a shipment gets this status, there is a new
row in `shipment_exceptions`, and dispatchers find it in the workbench (`GET /api/exceptions`).
It ends together with the status, so a shipment has at most one that is open:

| `resolution` | How it ended |
| --- | --- |
| `resumed` | A dispatcher solved the problem |
| `moved_on` | A carrier or driver reported the next step |
| `cancelled` | A dispatcher cancelled the shipment |

- **Reporting.** `POST /api/shipments/:id/exceptions` is for problems that nobody reported,
  such as a call from the receiver. On a delivered shipment it means: reopen it.
- **Another report** while it is open changes its reason, leg and time, and not how long it
  waits. The first reason stays in the status history.
- **Resuming.** `POST /api/exceptions/:id/resume` lets the legs decide where the shipment goes
  on. A leg that somebody has picked up (`started_at`) is `in_transit` again, any other waits
  for its pickup as `booked`. That is the only way back to `booked`. It is not a second
  booking, so `shipment.booked` is not published again.
- **No label.** A leg whose label could not be bought cannot go on. The answer is
  `label_missing`, until a dispatcher has given the shipment other legs.
- **Notes** are for our staff. Customers read the reason of an exception word for word.

## The timeline

The page of a shipment shows `GET /api/shipments/:id/timeline`: the status history and the
tracking events in one list, sorted by when they happened. A carrier event and the status that
came from it are one entry, with the place of the scan. An event that did not change the status
is an entry of its own, so late scans are there too.

## The estimated date

`estimated_at` is when the shipment will probably arrive: the time of its current status, and
what shipments of the same service level on the same lane usually took from there. A lane is
a region to a region. The job `delivery-estimates` counts the medians every night, from
shipments of the last 90 days that were delivered.

- It is empty when the lane has fewer than 5 such shipments, and in every status but
  `booked`, `picked_up`, `in_transit` and `out_for_delivery`. The pages then show the
  promised date.
- It is also empty when a shipment goes back to `in_transit` after an `exception` or a failed
  attempt. The median is for the whole way, and a part of it is done already.
- It changes when the status of the shipment changes. A second scan with the same status
  does not move it, and neither does a new count of the medians.
- It is the usual time and no promise, so it passes for about half of all shipments. The
  pages then go back to the promised date, from the next day on (`expectedDate()` in the
  contracts). The public API sends both dates as they are.

## Multi-leg shipments

Each leg has its own status, using the same names. The shipment's status follows
its legs:

- `picked_up` when the first leg is picked up;
- `in_transit` while any leg other than the last is moving, and between legs;
- `out_for_delivery` and `delivered` only from the last leg;
- `exception` when a leg has one, until a later leg has the goods. When staff raise one
  between two legs, it goes to the leg that should go next. The finished leg stays
  `delivered`.

A new pickup clears an exception as well, for example after a failed label or a missed
first attempt. Cancelling a shipment cancels every leg that is not delivered yet.

A first leg reporting "delivered" means it reached the hand-over point. It must
not mark the shipment delivered.

## Replacing legs

A booking has one leg. Until the first pickup, a dispatcher can put other legs in its place
with `PUT /api/shipments/:id/legs`: another carrier, another service, or several legs with
a hand-over address between them. That is also the way out when a label could not be bought.

The first report that a carrier or driver has the goods closes this way, also when it comes
too late to change the status. It is kept in `started_at` of the leg. An exception from a
carrier counts, because carriers only report problems with goods that they have.

- The old legs become `cancelled` and get `replaced_at`. Their labels are voided. The API
  no longer shows them, and later scans of them change nothing.
- The new legs start as `booked` and get labels of their own.
- The status of the shipment does not change. After an `exception`, it stays there until a
  dispatcher resumes it, or until the next pickup.
- The customer's price and promised date stay as they were.
