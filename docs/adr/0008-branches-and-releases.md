# 0008. Short branches, `develop`, releases to `main`

Status: accepted, 22 June 2026. Owner: Priya Raman

## Context

Seven people change one repository. We want small changes, reviewed by someone
else, and a `main` branch that a person has signed off.

## Decision

- Branch from `develop` as `feat/HB-123-short-description` (or `fix/`, `chore/`,
  `docs/`). Aim for a branch that lives less than two days.
- Every change is a PR into `develop`. CI must pass and another engineer must
  review it.
- Rebase on `develop` before merging. Merge with "rebase and merge".
- At the end of a sprint, a release PR takes `develop` to `main`. It needs an
  approving review as well as CI.
- Nobody force-pushes `main` or `develop`.

## Consequences

- `develop` moves quickly and `main` moves once per sprint.
- A change can pass CI on its branch and still clash with another once both are
  merged. CI also runs on `develop`, and whoever broke it fixes it first.
