# 0046: Backend coverage threshold is 90%, in CI and locally

**Status:** Accepted

**Date:** 2026-12-11

**Amends:** [0028](0028-backend-testing-and-coverage.md) (the 80% threshold)

## Context

Decision 0028 set an 80% total coverage gate for the backend. CI enforced
80%, but `backend/scripts/verify-local.sh` used 90%, so the two disagreed
(#41). Actual coverage was 92.9% when this was decided, so the 80% gate
allowed a large drop before failing.

## Decision

- The backend's total coverage must be at least 90%. CI's `backend-test` job
  (`COVERAGE_THRESHOLD` in `.github/workflows/verify.yml`) and
  `backend/scripts/verify-local.sh` both use 90, and must stay equal.
- Measurement is unchanged from 0028: `-coverpkg` over every package except
  `graph/generated` and `graph/model`.
- The owner wants coverage as high as is feasible. Raise the threshold again
  when coverage settles well above it; do not lower it to make a change pass.
  Add tests instead.

## Alternatives rejected

- Keep 80% in both places: matches 0028 but lets coverage slide about 13
  points unnoticed.
- 90% locally and 80% in CI: the mismatch #41 asked to remove.

## Platforms

backend
