# 0040: The web chart labels each time with the offset implied by its own localTime

**Status:** Accepted

**Date:** 2026-11-30

## Context

Issue #22. The chart axis and tooltips formatted every time with one offset,
`timeZoneOffsetSeconds`, which the backend reports as the offset in effect at
request time ([0038](0038-backend-noaa-gmt-and-iana-station-zone.md)). A window
that crosses a DST change (the window is 48 hours, noon to noon) therefore
showed labels an hour off on one side of the change, for example `02:xx` on a
spring-forward day, an hour that does not exist. Formatting also used the
browser's zone for part of the work, so a visitor's own DST rules could leak in.

## Decision

- Each prediction and extreme already carries `localTime`, the station wall
  clock, and `timestamp`, the instant. The web derives a point's offset as
  `localTime - timestamp` (`offsetFromLocalTime`).
- `buildOffsetLookup(points, fallbackSeconds)` returns a function that gives the
  offset of the nearest valid point, clamped to the ends of the data. It uses
  `fallbackSeconds` (`timeZoneOffsetSeconds`) only when no point is usable.
- `TideChart` uses that lookup for axis labels, both tooltip branches, and the
  station-day bounds of the six-hourly refresh.
- `formatStationTime` formats a shifted instant with `timeZone: 'UTC'`, so the
  browser's zone never applies.

## Alternatives rejected

- Add an IANA `timeZone` field to the API and format with it: the zone is null
  for 87 stations (the 22 with US rules at a fallback offset and the 65 fixed
  fallbacks, see 0038), so those would still need the derived offset.

## Consequences

- Ticks stay at UTC 4-hour positions, because Highcharts 12 has no hook for a
  per-timestamp offset. Labels are right; tick spacing is not aligned to station
  hours on a transition day.
- A tick within 3 minutes of the transition instant (half the 6-minute
  prediction spacing) may take either side's offset.
- Stored `Station.timeZoneOffset` is unchanged and is not used for display.
- No schema or backend change. The tide query now also requests the existing
  `localTime` field on predictions and extremes (an additive, client-only change).

## Platforms

web

## Source

Issue #22; design in
`docs/superpowers/specs/2026-11-30-issue-22-chart-dst-labels-design.md`.
