# 0007. Prisma, raw SQL where needed, safe migrations

Status: accepted, 19 June 2026. Owner: Adaeze Obi

## Context

Most of our data access is simple. Some of it is not: stock needs row locks, the
relay needs `SKIP LOCKED`, and reports aggregate millions of rows.

## Decision

Prisma for schema, migrations and ordinary queries. Raw SQL through
`$queryRaw` with bound parameters for locks, bulk work and reports, kept in the
owning module.

Migrations on large tables follow expand and contract:

1. add the new thing, nullable and unused;
2. write to both;
3. backfill in batches, outside the migration;
4. switch reads;
5. remove the old thing in a later release.

Indexes on `shipments` and `tracking_events` are created with `CONCURRENTLY`, in
a migration of their own.

## Consequences

- Every release can be rolled back without restoring the database.
- Schema changes take several PRs, and that is intended.
- Raw SQL is not checked by the compiler, so it needs an integration test.
