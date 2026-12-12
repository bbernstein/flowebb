# 0048: waterLevel and tideType describe now, whatever window is requested

**Status:** Accepted

**Date:** 2026-12-12

## Context

`tides(stationId, startDateTime, endDateTime)` returns the window's
predictions and extremes, and also `waterLevel` and `tideType`, which
describe the tide now. The backend computed those two from the days it
loaded for the window only. #45 (PR #50) widened that from the window to
every loaded day: the window's days plus the day after, and for subordinate
(type `S`) stations the day before too.

That still left a gap. For a window whose loaded days do not cover now, such
as the web chart's chunks of up to 7 future days (`useTideDays`),
`tideType` was null and `waterLevel` was the nearest loaded sample, not the
current level. The smoke test hit the null `tideType` once (#51).

## Decision

- When the days loaded for the window do not include now's station-local
  day and the day after (plus the day before, for type `S` stations), the
  backend also loads those days and computes `waterLevel` and `tideType`
  from them alone. The window's `predictions` and `extremes` are unchanged.
- The extra days go through the same per-station-day cache (0009), so a
  repeat request costs only cache reads. On a cache miss it is one more NOAA
  fetch for that request.
- If those days cannot be loaded, the request fails with the NOAA error, as
  in 0020, rather than returning a wrong current level.
- The schema is unchanged. `tideType` stays nullable: it is still null when
  the data does not bracket now.

## Alternatives rejected

- Widen the window's own load to reach now: a window far from now (up to
  30 days long, at any date) would load every day in between.
- Leave the backend as is and only relax the smoke check: the API would keep
  returning a wrong `waterLevel` for such windows, even though no client
  shows it today.
- Make the fetch failure non-fatal and return the old values: that hides a
  NOAA failure as plausible-looking data, which 0020 forbids.

## Platforms

backend. No client change: firmware and the web info panel already ask for
windows that contain now, and the web chart ignores these two fields.

## Source

Issue #51 and PR #53 (smoke-side fix); follows #45 / PR #50.
