# 0050: Days from a failed NOAA request are not cached, and are filled from highs and lows

**Status:** Accepted

**Date:** 2026-12-16

## Context

The backend makes two NOAA requests for the days missing from the cache: the
6-minute predictions and the highs and lows. When only one failed, the days
were still cached, without predictions or without extremes, until the entry
expired (7 days by default). The fallback that interpolates from the extremes
(0010, 0020) ran only when no loaded day had predictions, so one such day
among cached days came back as a hole in `tides.predictions`, and
`waterLevel` was interpolated across it (#55).

An error is not always a failure. For subordinate (type `S`) stations NOAA
answers the 6-minute request with HTTP 200 and the error "No Predictions data
was found". In a sample on 2026-12-16, all 40 type `S` stations did so, and
all 120 type `R` stations returned data for both requests.

## Decision

- The station type decides whether a day is complete. A type `S` day needs
  only the highs and lows; an error on its predictions request is expected.
  For a type `R` station both requests must succeed.
- Days that are not complete are used for the response but not saved, so the
  next request asks NOAA again.
- A local day without predictions, among days that have them, is filled with
  6-minute samples interpolated from the extremes. This applies to the
  window and to the days loaded for `waterLevel` and `tideType` (0048).
- When the predictions request fails for the first loaded day, the extremes
  request starts one day earlier, so the samples before that day's first high
  or low have an extreme to start from. That extra day is not cached.
- An HTTP status of 400 or above is a `NoaaAPIError`, even if the JSON body
  has no `error` object.
- If both requests fail, the request fails, as in 0020.

## Consequences

- While NOAA is failing, every request for an uncached day calls NOAA again.
- If only the highs and lows fail, the response still has `predictions` but
  lacks the `extremes` of those days, with no error.
- Incomplete days cached before this change stay until they expire. Missing
  predictions in them are filled from their extremes.

## Alternatives rejected

- Skip caching on any error: type `S` stations, most of NOAA's list, would
  never be cached.
- Match NOAA's "No Predictions data was found" text: it depends on wording
  that NOAA can change, and the station type already gives the answer.
- Cache incomplete days with a short TTL: the cache has one TTL for all
  entries, and a day filled from extremes is less accurate than NOAA's.

## Platforms

backend. The schema is unchanged.

## Source

Issue #55, found while reviewing the tide gauge firmware.
