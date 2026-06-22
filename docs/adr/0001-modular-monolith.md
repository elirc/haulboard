# 0001. One codebase, two processes

Status: accepted, 16 June 2026. Owner: Priya Raman

## Context

Thirteen domains, seven engineers, one product. The domains share transactions:
booking touches quotes, shipments, legs and the outbox together. Background work
(polling, webhook delivery, invoicing) must not slow down requests.

## Decision

One NestJS codebase with a module per domain. It starts in two ways: `main.ts`
serves HTTP and `worker.ts` runs jobs. Both use the same image.

## Consequences

- A booking stays a single database transaction.
- We scale the API and the worker separately, though we deploy them together.
- Module boundaries are held by review and lint rules, not by a network. If we stop
  caring, they will rot.
- A bad migration affects everyone.

## Alternatives

Separate services per domain would give hard boundaries, and would also bring
distributed transactions and seven deployments for seven people.
