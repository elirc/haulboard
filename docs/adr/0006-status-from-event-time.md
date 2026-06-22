# 0006. Order tracking by event time

Status: accepted, 19 June 2026. Owner: Tomasz Wieczorek

## Context

Carriers send events twice, late and in the wrong order. A driver's phone can be
offline for hours. If the last event to arrive wins, a delivered shipment goes
back to "in transit".

## Decision

Keep every event with `occurred_at` and `received_at`. Identify an event by
carrier and carrier event key, with a unique constraint. Change the status only
when `occurred_at` is later than `shipments.status_occurred_at` and the state
machine allows it.

For carriers that send no event id, build the key from the fields that identify
the scan.

## Consequences

- Repeats and late events are harmless, and the timeline is still complete.
- We trust carrier clocks. An event more than 15 minutes in the future is recorded
  but does not change the status.
- A carrier that corrects an earlier scan needs a dispatcher.
