# 0003. Publish events through an outbox

Status: accepted, 17 June 2026. Owner: Tomasz Wieczorek

## Context

A delivery must update the shipment, tell the customer's systems, notify people
and create charges. If we save to PostgreSQL and then add a job to Redis, a crash
between the two loses the event. In the other order, we announce things that never
happened.

## Decision

Write events to `outbox_events` in the same transaction as the change. A relay in
the worker reads unpublished rows with `FOR UPDATE SKIP LOCKED` and adds one job
per consumer to `events.<consumer>`.

## Consequences

- Events are never lost, and may be repeated. **Every consumer must be
  idempotent**, normally through `processed_events`.
- Consumers fail separately.
- There is a delay, about one second by default.
- The outbox grows and needs cleaning.

## Alternatives

Adding jobs after commit is simpler and loses events. Change data capture is
robust and is one more system to run.
