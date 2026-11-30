# Issue #22: tide chart labels across a DST change (design)

**Status:** approved approach (web only), design awaiting owner approval
**Date:** 2026-11-30

## Why

`web/src/components/TideChart.tsx` labels every time with one offset,
`tideData.timeZoneOffsetSeconds`, which is the station's offset at request
time (ADR 0038). When the 48-hour window crosses a DST change, points on the
other side of the change are labeled one hour off. The same offset sets the
day window when the chart refreshes every 6 hours.

## Goals

- Axis labels and tooltips show the correct station-local time for every
  point, including on spring-forward and fall-back days.
- The 6-hourly refresh window uses the offset in effect at refresh time.
- Works for every station, including the 22 US-rules and 65 fixed-offset
  fallback stations that have no IANA zone name.

## Non-goals

- No schema or backend change. (The optional `timeZone` field from ADR 0038
  stays a possible later addition.)
- Tick positions stay where Highcharts puts them (every 4 h on UTC). Only the
  label text changes. Highcharts 12 removed the per-timestamp
  `getTimezoneOffset` hook, and repositioning ticks is a separate cosmetic
  change.
- The offset saved in browser storage (`storage.ts`) is not changed. It is
  written but never used for display: `page.tsx` always displays a station
  from a fresh `fetchStations` result.

## Approaches

1. **Web only, offset from each point's `localTime` (picked by owner).**
   Each prediction and extreme has `localTime` (station wall clock, no zone)
   and `timestamp` (UTC ms). Their difference is the exact offset at that
   point. No API change, no backend deploy, and it covers stations without an
   IANA name.
2. Backend adds optional `timeZone: String` (IANA name) and web formats with
   `Intl.DateTimeFormat`. It would be null for 87 stations, so the web would
   still need approach 1 as a fallback. It is also a two-platform change.

## Design

- New utilities in `web/src/utils/dateTime.tsx`:
  - `offsetFromLocalTime(localTime, timestamp)`: parses `localTime` as UTC
    wall-clock fields, returns `(wallMs - timestamp) / 1000` in seconds, or
    `null` if `localTime` does not parse.
  - `buildOffsetLookup(points, fallbackSeconds)`: takes the predictions and
    extremes, keeps the points with a valid offset, sorts them by timestamp,
    and returns `(timestamp) => offsetSeconds`. The returned offset comes from
    the nearest point (binary search). With no usable points it returns
    `fallbackSeconds`.
- `TideChart.tsx` builds one lookup per render from `tideData`, with
  `tideData.timeZoneOffsetSeconds` as the fallback, and uses it for:
  - x-axis label formatter: `formatStationTime(v, offsetAt(v))`
  - both tooltip branches (extreme and curve point)
  - refresh: `getStationDayBounds(newTime, offsetAt(newTime))`
- Points are 6 minutes apart, so between points the offset comes from the
  nearest point. Only an axis tick within 3 minutes of the exact transition
  instant could take the other side's offset. Ticks fall on whole UTC hours
  and US transitions happen at 06:00/07:00 UTC, so in practice the tick at
  the transition instant itself is the only case. Either label is defensible
  there.

## Tests

- `dateTime.test.ts`: `offsetFromLocalTime` (EST, EDT, half-hour zone,
  invalid string) and `buildOffsetLookup` (nearest point, exact match,
  before the first and after the last point, empty input falls back, invalid
  `localTime` skipped, unsorted input).
- New `TideChart` test: mock Boston (8443970) data for 2027-03-14 with
  `localTime` values across the 07:00Z spring-forward, plus a fall-back case
  for 2027-11-07. Mock Highcharts to capture options. Check that the axis
  formatter and tooltip produce 01:xx before the change and 03:xx after, and
  never 02:xx. The refresh uses the post-change offset.

## Left to the builder

Where the lookup is memoized, and how to mock Highcharts in Jest.
