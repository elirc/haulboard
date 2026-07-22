# 0005. One port, one adapter per carrier

Status: accepted, 18 June 2026. Owner: Hana Sato

## Context

The three carriers differ in protocol, authentication, money, time and the way
they fail. One answers HTTP 200 for errors.

## Decision

Define a `CarrierAdapter` port: `getRates`, `createLabel`, `fetchLabel`,
`voidLabel`, `fetchTracking`. `createLabel` returns the tracking number and says
whether the label is `ready` or `pending`. We save the number before asking for the
label. Each adapter translates to our types and raises one of a few
errors: `CarrierTimeout`, `CarrierUnavailable`, `CarrierRateLimited`,
`CarrierRejected`.

The first three are temporary. The shared client repeats reads by itself. It
repeats a write only when the carrier makes that safe: Pronghorn by
`Idempotency-Key`, Tidewater by `reference` (one per leg, because a repeated
reference returns the first booking). For Kestrel, the adapter calls
`parcels.find` first, creates once, and leaves the next try to the job.

The leg's reference is the key at all three carriers, and it is used once. After a
label is voided, Pronghorn and Tidewater still know the old reference and return the
dead booking. So a replacement is a new leg with its own reference. An adapter that gets
a cancelled booking back raises `CarrierRejected`. Pronghorn's answer does not show that
a label was voided. There, only `fetchLabel` notices. Kestrel forgets the reference, and
would sell a second label for it. So whoever buys a label checks right before the call
that the leg still needs one.

A shared HTTP client gives adapters timeouts, retries with backoff, a circuit
breaker per carrier, and the call log.

## Consequences

- The rest of the system handles four errors, whatever the carrier.
- Adding a carrier means an adapter, a status map and a contract document.
- Features that only one carrier has do not fit the port. We accept that for now.

## Testing

Adapters are tested against the mock services with failures switched on. Tests
that stub our own HTTP client do not count as adapter tests.
