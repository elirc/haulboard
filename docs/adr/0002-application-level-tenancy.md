# 0002. Scope tenants in the application

Status: accepted, 16 June 2026. Owner: Priya Raman

## Context

Customers must never see each other's data. Staff work across accounts all day,
and background jobs have no user at all.

## Decision

Rows carry `customer_id`. Each request builds a `TenantContext` from the session
or the API key. Services pass it to `scopeToTenant(ctx, where)` when they read or
change tenant rows. A row outside the caller's scope is reported as 404, not 403,
so that ids cannot be probed.

Jobs use an explicit system context, so unscoped access is visible in the code.

## Consequences

- Queries stay plain, and staff access needs no special database role.
- **A forgotten scope is a data leak.** The database will not catch it. Reviews
  check every new query, and every tenant endpoint needs a test that uses two
  customers.

## Alternatives

PostgreSQL row-level security would enforce this in the database. It needs a
setting on every pooled connection and a bypass role for staff and jobs, and it
makes slow queries harder to explain. It is worth another look if scoping mistakes
reach production.
