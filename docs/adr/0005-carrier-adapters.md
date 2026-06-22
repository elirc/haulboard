# 0005. One port, one adapter per carrier

Status: accepted, 18 June 2026. Owner: Hana Sato

## Context

The three carriers differ in protocol, authentication, money, time and the way
they fail. One answers HTTP 200 for errors.

## Decision

Define a `CarrierAdapter` port: `getRates`, `createLabel`, `voidLabel`,
`fetchTracking`. Each adapter translates to our types and raises one of a few
errors: `CarrierTimeout`, `CarrierUnavailable`, `CarrierRateLimited`,
`CarrierRejected`. Only the first three may be retried.

A shared HTTP client gives adapters timeouts, retries with backoff, a circuit
breaker per carrier, and the call log.

## Consequences

- The rest of the system handles four errors, whatever the carrier.
- Adding a carrier means an adapter, a status map and a contract document.
- Features that only one carrier has do not fit the port. We accept that for now.

## Testing

Adapters are tested against the mock services with failures switched on. Tests
that stub our own HTTP client do not count as adapter tests.
