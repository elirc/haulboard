# 0004. Server-side sessions for the web app

Status: accepted, 17 June 2026. Owner: Priya Raman

## Context

Warehouse and driver devices are shared and get lost. An admin must be able to end
a session at once.

## Decision

A random 256-bit token in an `HttpOnly`, `SameSite=Lax` cookie. We store its
SHA-256 hash in `sessions`. Sessions end after 12 hours, or 30 minutes idle for
the driver and warehouse roles. Changing a role or password ends that user's
sessions.

The public API uses API keys, not sessions.

## Consequences

- Ending a session works immediately.
- Each request reads the session. It is one indexed lookup.
- Cookies need CSRF protection: `SameSite=Lax`, plus an `Origin` check on writes.

## Alternatives

JWTs avoid the lookup but cannot be withdrawn without a list to check, which is
the lookup again.
