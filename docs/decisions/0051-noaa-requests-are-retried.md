# 0051: Failed NOAA requests are retried within a time limit

**Status:** Accepted

**Date:** 2026-12-29

## Context

On 2026-12-29 NOAA answered some requests with an HTML page instead of JSON for
about 40 seconds, and the API returned an error for an uncached day of a
subordinate station (#59). The HTTP client had a `MaxRetries` option, but never
used it, so one bad answer was enough. Each request could also take 30 seconds,
which is the whole Lambda timeout, and a tide query makes two in a row. In a
direct check that day, a NOAA gateway page (HTTP 504) took 10 seconds to arrive.

## Decision

- `pkg/http/client` retries after a network error (including a timed-out try),
  a 5xx status, or an answer whose content type is `text/html`, whatever its
  status. It waits 200 ms before the first retry, and twice as long each time.
- 4xx statuses and JSON answers with an `error` object are not retried. The
  latter are normal for subordinate stations (0050).
- The GraphQL Lambda allows 8 seconds per try, 2 retries, and 12 seconds for a
  request with all its tries. The predictions and the highs and lows then take
  at most 24 seconds together.
- When every try fails, the client returns the last result, and callers check
  the status before they report a decoding error. A station list with an error
  status is an error, not an empty list.

## Consequences

- Short NOAA failures are hidden from clients. An outage longer than a few
  seconds still returns an error for days that are not cached.
- A NOAA answer slower than 8 seconds is now a failed try. The slowest
  invocation in the two weeks before the outage took 2.8 seconds.
- A window away from now loads the days around now as well (0048). If neither
  is cached and NOAA hangs, the query can still reach the Lambda timeout.

## Alternatives rejected

- Retry in the smoke test only: users would still get the error.
- Longer waits, to outlast an outage like this one: a user would wait longer
  than the Lambda timeout allows.
- Raise the Lambda timeout: the API is called through API Gateway, which has
  its own limit, and a page that loads for 30 seconds is already broken.

## Platforms

backend. The schema is unchanged.

## Source

Issue #59.
