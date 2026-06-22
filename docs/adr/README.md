# Architecture decision records

One page per decision that would be expensive to reverse. To change a decision,
write a new record and mark the old one as superseded.

| # | Decision | Status |
| --- | --- | --- |
| [0001](0001-modular-monolith.md) | One codebase, two processes | Accepted |
| [0002](0002-application-level-tenancy.md) | Scope tenants in the application | Accepted |
| [0003](0003-transactional-outbox.md) | Publish events through an outbox | Accepted |
| [0004](0004-server-side-sessions.md) | Server-side sessions for the web app | Accepted |
| [0005](0005-carrier-adapters.md) | One port, one adapter per carrier | Accepted |
| [0006](0006-status-from-event-time.md) | Order tracking by event time | Accepted |
| [0007](0007-prisma-and-migrations.md) | Prisma, raw SQL where needed, safe migrations | Accepted |
| [0008](0008-branches-and-releases.md) | Short branches, `develop`, releases to `main` | Accepted |
