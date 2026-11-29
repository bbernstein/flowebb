# 0038: Backend fetches NOAA in GMT and uses a lat/lon-derived IANA zone

**Status:** Accepted

**Date:** 2026-11-27

## Context

Issue #9. The backend requested NOAA data with `time_zone=lst_ldt` but parsed
each time with a fixed offset built from NOAA's whole-hour standard-time
correction ([0015](0015-backend-times-in-station-local-zone.md)). `lst_ldt`
includes daylight saving, so while DST was in effect (about 8 months a year)
every timestamp was one hour late. Verified against the live API: Boston
8443970 on 2026-07-01 has a high tide at `00:38` with `lst_ldt` and `04:38`
with `gmt`, so the real offset was -4 h, but the backend parsed `00:38` at -5 h
and got 05:38Z. A fixed offset also cannot represent transition days, and
`Truncate(24*time.Hour)` cut days on UTC boundaries, not station-local ones.

## Decision

- Request NOAA with `time_zone=gmt` and parse as UTC, so instants are correct
  on every day, including transition days. `begin_date` and `end_date` carry
  a time of day (`yyyyMMdd HH:mm`), set to the station-local day boundaries
  converted to UTC.
- Each station gets a DST-aware IANA `*time.Location`, found from its lat/lon
  with the embedded boundary library `github.com/ringsaturn/tzf`
  (`backend/internal/timezone`). Day grouping, cache day keys, and local-time
  strings use that location.
- Fallback: if the lookup fails, returns an `Etc/*` zone, or its standard
  offset disagrees with NOAA's `timeZoneCorr`, the station falls back. Most
  fall back to a fixed zone at NOAA's offset (the old behavior). The exception
  is a US border station: if the lat/lon zone is a US DST zone whose standard
  offset is within 2 hours of NOAA's, the station gets US DST rules at NOAA's
  standard offset (issue #23).
  - A real IANA zone is used when one exists at that offset, so the location
    keeps a name: −5 `America/New_York`, −6 `America/Chicago`, −7
    `America/Denver`, −8 `America/Los_Angeles`, −9 `America/Anchorage`, −10
    `America/Adak`.
  - Otherwise a zone is built from a POSIX rule with US DST rules, for example
    `<-11>11<-10>,M3.2.0,M11.1.0` (second Sunday of March and first Sunday of
    November, 02:00 local). It is built once per offset and memoized.
  - A gap larger than 2 hours suggests bad data, not a zone border, so that
    station stays fixed.
  - Survey (2026-11-29, 3502 NOAA prediction stations): 87 fall back. 22 are US
    stations and get the new rules. The other 65 are non-US or open-ocean
    points and stay fixed. See `docs/plans/issue-23-us-fallback-dst.md`.
  - Trade-off, accepted: for Guantanamo Bay (NOAA −4) and the four −11
    Alaska stations in the Nome zone, NOAA's standard offset itself looks
    wrong. NOAA stays authoritative, so these stations get NOAA's offset plus
    one hour in summer.
- `timeZoneOffsetSeconds` and `Station.timeZoneOffset` are the offset in
  effect at request time. Names, types, and nullability are unchanged.
- Lookups are memoized per coordinate, and `timezone.Warm()` builds the finder
  at Lambda init so the first request does not pay for it.
- `time/tzdata` is embedded, so the Lambda does not depend on OS zoneinfo.
- tzf requires a newer Go, so `backend/go.mod` moved from Go 1.23.4 to 1.25.0.
  The linux/arm64 `bootstrap` binary grew from 20.07 MB to 31.75 MB (+11.7 MB,
  +58%); gzipped, from 9.2 MB to 14.4 MB. The boundary data in tzf is most of it.

## Alternatives rejected

- Map NOAA's `timeZoneCorr` plus state or region to an IANA zone by hand: no
  dependency, but a hand-kept table with edge cases (Cuba, Mexico, Bermuda).
- Ask the NOAA per-station endpoint for `observedst`, then map to a US-rules
  zone: uses NOAA's own flag, but costs an extra NOAA call per new station.
- Keep `time_zone=lst`: instants are correct with the fixed offset, but
  local-time strings and day boundaries still need the station's DST rules,
  so a per-station zone is needed anyway.
- Keep `lst_ldt` and fix the parsing: the instants are only recoverable if
  the DST state of each time is known, which is the problem to be solved.

## Consequences

- Cache entries written by the old code hold shifted times. They clear by TTL
  (DynamoDB `CACHE_DYNAMO_TTL_DAYS`, default 2). Deploy is backend only.
- One offset per response is still approximate for a multi-day range that
  crosses a DST change. Local-time strings are exact. If clients need more, add
  an optional `timeZone` (IANA name) field later; that is backward compatible.
- Stations that fall back to a fixed offset keep the old DST error. These are
  the 65 non-US or open-ocean fallbacks. The 22 US fallbacks get US DST rules
  (issue #23). Web chart labels across a DST change: #22.
- For the trade-off stations (Guantanamo Bay and the −11 Alaska stations), only
  local-time strings, station-day bounds, and the reported offset change. The
  instants are unaffected, because NOAA data is fetched in GMT.
- The tzf finder holds about 45 MB of live heap. With Go's default GC target,
  measured Lambda Max Memory Used went from 48 MB to 147 MB of the 256 MB
  configured (2026-11-28). If it nears 200 MB, set `GOMEMLIMIT` or raise the
  Lambda memory in `infra/`.
- CI: the golangci-lint step uses `install-mode: goinstall`, so lint is built
  with the Go toolchain that setup-go reads from `go.mod`. The prebuilt
  v1.64.8 binary is built with Go 1.24 and may refuse a module targeting 1.25.
- gqlgen (still v0.17.64) is pinned as a `tool` in `go.mod` and run with
  `go tool gqlgen generate`. `go install gqlgen@v0.17.64` uses gqlgen's own
  `golang.org/x/tools v0.24.0`, which does not build on Go 1.25. The tool
  directive resolves it through our module, where `x/tools` is v0.26.0.
  Generated code is unchanged.

## Platforms

backend (constrains web and firmware through the API)

## Source

Issue #9; investigation and owner decision in
`docs/plans/issue-9-dst-investigation.md`.
