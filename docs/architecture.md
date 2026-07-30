# Architecture

Haulboard stores and ships goods on behalf of business customers. Customers book
shipments and watch them move; our staff run the warehouses, the vans and the
invoicing; three outside carriers move whatever we do not move ourselves.

This document describes the shape of the system. The reasons behind the main
choices are in the [ADRs](adr/README.md).

## Processes

| Process | Path | Port | What it does |
| --- | --- | --- | --- |
| API | `apps/api` (`main.ts`) | 3400 | HTTP for the web app, the [public API](public-api.md) and inbound carrier webhooks |
| Worker | `apps/api` (`worker.ts`) | none | Outbox relay, event consumers, polling, webhook delivery, notifications |
| Web | `apps/web` | 5400 | React single-page app for customers and staff, including the driver view |
| Pronghorn Express | `apps/carriers/pronghorn` | 4701 | Mock carrier: REST and JSON |
| Tidewater Freight | `apps/carriers/tidewater` | 4702 | Mock carrier: XML over one endpoint, polling only |
| Kestrel Courier | `apps/carriers/kestrel` | 4703 | Mock carrier: JSON-RPC with OAuth tokens |
| PostgreSQL | Compose | 5470 | System of record |
| Redis | Compose | 6470 | BullMQ queues and rate-limit counters |
| Files | Compose volume | none | Photos and signatures of deliveries. Stands in for an object store |

The API and the worker are the same image started with different commands. See
[ADR 0001](adr/0001-modular-monolith.md).

```mermaid
flowchart LR
  Web[Web app] --> API
  Customer[Customer systems] -->|public API| API
  Carriers[Mock carriers] -->|tracking webhooks| API
  API --> PG[(PostgreSQL)]
  Worker --> PG
  Worker --> Redis[(Redis)]
  API --> Redis
  API --> Files[(Files)]
  API -->|rates| Carriers
  Worker -->|polling, labels| Carriers
  Worker -->|signed webhooks| Customer
```

## Repository layout

```
apps/
  api/            NestJS modules, one folder per domain, two entry points
  web/            React and Vite, one feature folder per domain
  carriers/       pronghorn, tidewater, kestrel
packages/
  contracts/      Types, statuses, event names and zod schemas shared by API and web
  db/             Prisma schema (one file per domain), migrations, seeds
  carrier-kit/    Failure modes and control endpoints shared by the mock carriers
e2e/              Playwright tests
docs/             You are here
```

## Rules between modules

1. A module owns its tables. Other modules read them through the owner's service,
   not through Prisma. Reporting is the one exception: it may read anything, in
   read-only queries.
2. A module that needs to react to something in another module consumes a domain
   event. A module that needs an answer now calls the other module's service.
3. Carrier formats stop at the adapter. Nothing outside `modules/carriers` and
   `modules/tracking/inbound` knows what a carrier payload looks like.
4. Types that cross the HTTP boundary live in `packages/contracts`.

## A request, end to end

A customer books a shipment:

1. `POST /api/quotes/:id/book` arrives. The session guard resolves the user, the role
   guard checks the permission, and the tenant context records which customer
   accounts the caller may see.
2. `QuotesService` locks and checks the quote, and writes the shipment, its leg and a
   `shipment.booked` row in `outbox_events`, all in one transaction. So is the row in
   the audit log that says who did it.
3. The outbox relay in the worker picks the row up and enqueues one job per
   interested consumer: labels, customer webhooks, notifications.
4. Each consumer runs, retries and fails on its own. A slow customer endpoint does
   not hold up the label.

## Calls to and from other systems

These rules apply to every integration. `CONTRIBUTING.md` turns them into a
checklist for reviews.

**Calls we make**

- Every call has a timeout. The default is 5 seconds.
- Retry only what is safe to repeat: reads, and writes that carry an idempotency key.
- Back off exponentially with jitter, and respect `Retry-After`.
- Stop calling a carrier that keeps failing, and show that state to staff.

**Calls we receive**

- Verify the signature over the raw body before parsing it.
- Store the receipt, answer 2xx quickly, and process in a job.
- Expect duplicates and out-of-order delivery. Both are normal.

**Addresses that customers give us**

- Webhook URLs must be public `https` addresses in production. We refuse private and
  local addresses, check again when we connect, and do not follow redirects.
- The check is part of the connection: `WebhookTargets` looks up the name and hands over
  only the addresses that it checked. Do not check first and call later, because the name
  can lead somewhere else the second time.
- On your own machine `WEBHOOK_TARGETS=any` lets a webhook reach a local receiver.
  Production refuses to start with it.

## Tenancy

Rows that belong to a customer carry `customer_id`. Customer users see one
account. Staff see all accounts their role allows. Scoping happens in the
application; see [ADR 0002](adr/0002-application-level-tenancy.md).

One page is open to anybody who has its address: `/track/:token`, for the people who wait
for a shipment. `modules/tracking/links` makes the links, and `tracked-shipment.ts` names
every field that a stranger gets. It has cities, dates and statuses, and no names, no
streets and no text that somebody typed.

## Observability

Logs are JSON with a request or job correlation id. `/health/live` reports that
the process runs; `/health/ready` checks PostgreSQL and Redis. Queue depth is
exposed at `/internal/queues` for staff with the admin role.

## Not in scope

Route optimisation, live maps, real payments, real email or SMS, and real carrier
accounts. A route is an ordered list of stops that a dispatcher arranges by hand.
