# Issue #23: US stations that fall back to a fixed offset get US DST rules

**Spec:** issue #23, option 1, chosen by the owner on 2026-11-29: "For these
stations, use the lat/lon zone's DST rules but NOAA's standard offset ... That
keeps NOAA's offset authoritative, as now, and adds DST."

Background: ADR 0038 (`docs/decisions/0038-backend-noaa-gmt-and-iana-station-zone.md`).
Code: `backend/internal/timezone/timezone.go`.

## Survey (2026-11-29, 3502 NOAA prediction stations, `type=tidepredictions`)

87 stations fall back to a fixed zone. 22 of them have a nearby land zone that
is a US zone with DST but a different standard offset than NOAA's
`timeZoneCorr`:

| ID | Name | NOAA corr | lat/lon zone |
|---|---|---|---|
| 9462144 | North side (Aleutians) | −9 | America/Adak |
| 9462161 | East Cove | −9 | America/Adak |
| 9462239 | Applegate Cove, Chuginadak Island | −9 | America/Adak |
| TWC2223 | Herbert Island, west side | −9 | America/Adak |
| TWC2229 | Amukta Island, north side | −9 | America/Adak |
| 9454818 | Blue Fjord, Port Nellie Juan | −10 | America/Anchorage |
| 9458519 | Chowiet Island, Semidi Island | −10 | America/Anchorage |
| 8729082 | Deer Point Lake, North Bay, FL | −5 | America/Chicago |
| 8729142 | Sulphur Point, Port of Panama City, FL | −5 | America/Chicago |
| 8729547 | Okaloosa Island, FL | −5 | America/Chicago |
| 8729717 | Navarre, North Side, East Bay, FL | −5 | America/Chicago |
| 8770570 | Sabine Pass, TX | −5 | America/Chicago |
| 8726601 | Indian Rocks Beach (Coastal), FL | −6 | America/New_York |
| 8728408 | Dog Island, East End, FL | −6 | America/New_York |
| 8728486 | St. George Island, Northeast End, FL | −6 | America/New_York |
| TEC4667 | Guantanamo Bay | −4 | America/New_York |
| 9462450 | Nikolski, AK | −10 | America/Nome |
| 9462723 | Rootok Island, AK | −10 | America/Nome |
| 9463885 | Zapadni Bay, St. George Island, AK | −11 | America/Nome |
| 9468151 | Stebbins, Norton Sound, AK | −11 | America/Nome |
| 9469237 | Point Spencer, Port Clarence, AK | −11 | America/Nome |
| 9469338 | Lost River, Seward Peninsula, AK | −11 | America/Nome |

The other 65 fallbacks are non-US zones (Cuba, Jamaica, Pacific islands, and
others) or open ocean, and are out of scope.

## Design

In `lookup`, remember the first land (non-`Etc/*`) zone name seen while
probing, even when its standard offset does not match. If no zone matches
NOAA's offset, that first land zone is in the set of US DST zones, and its
standard offset is within 2 hours of NOAA's, return a **US-rules zone at
NOAA's standard offset** instead of the fixed zone. The 2-hour guard covers
all 22 survey stations (the largest gap is Nome −9 vs NOAA −11); a bigger
gap suggests bad data, not a zone border, so it stays a fixed zone.

US-rules zone for an offset:

- If a real IANA zone has that standard offset and US DST rules, use it, so the
  location keeps a real IANA name (useful for #22's optional `timeZone`
  field): −5 `America/New_York`, −6 `America/Chicago`, −7 `America/Denver`,
  −8 `America/Los_Angeles`, −9 `America/Anchorage`, −10 `America/Adak`.
- Otherwise (−4 and −11 in the survey; any other whole or fractional offset),
  build a zone from a POSIX TZ rule with US DST rules (second Sunday of
  March, first Sunday of November, 02:00 local), for example
  `<-11>11<-10>,M3.2.0,M11.1.0`. Build it with `time.LoadLocationFromTZData`
  on a minimal TZif v2 blob: no transitions, one standard type, and the POSIX
  string as the footer. The location's name is the POSIX string. Memoize per
  offset. If building fails, return the fixed zone.

Known trade-off (accepted with option 1): for Guantanamo Bay (−4) and the
−11 Norton Sound stations, NOAA's standard offset itself looks wrong. Option 1
keeps NOAA authoritative, so they get NOAA's offset plus one hour in summer.
Instants are unaffected in all cases (NOAA is fetched in GMT, ADR 0038); only
local-time strings, station-day bounds, and the reported offset change.

## Global Constraints

- Backend only. No GraphQL schema change. No new dependencies.
- NOAA's `timeZoneCorr` stays the standard offset for every station.
- Stations that already match (for example Boston → America/New_York) must be
  unchanged. Non-US fallbacks and open-ocean points stay fixed zones.
- Tests in `backend/internal/timezone/timezone_test.go`; ≥80% coverage.
- Run from `backend/`: `go test -race ./...` and
  `go run github.com/golangci/golangci-lint/cmd/golangci-lint@v1.64.8 run --timeout=5m`.

## Task 1: US-rules fallback in the timezone package

Files: `backend/internal/timezone/timezone.go`, `backend/internal/timezone/timezone_test.go`.

1. Add `usDSTZones`, a set of IANA names in the US that observe US DST:
   America/New_York, America/Detroit, America/Kentucky/Louisville,
   America/Kentucky/Monticello, America/Indiana/Indianapolis,
   America/Indiana/Vincennes, America/Indiana/Winamac,
   America/Indiana/Marengo, America/Indiana/Petersburg,
   America/Indiana/Vevay, America/Indiana/Tell_City, America/Indiana/Knox,
   America/Chicago, America/Menominee, America/North_Dakota/Center,
   America/North_Dakota/New_Salem, America/North_Dakota/Beulah,
   America/Denver, America/Boise, America/Los_Angeles, America/Anchorage,
   America/Juneau, America/Sitka, America/Metlakatla, America/Yakutat,
   America/Nome, America/Adak.
2. Change `match` (or add a helper) so `lookup` can learn the first land zone
   name seen at the point and at the probes, without changing which zone wins
   when one matches.
3. After probing fails: if the first land zone is in `usDSTZones` and
   |standardOffset(zone) − stdOffsetSeconds| ≤ 2 h, return
   `usRulesZone(stdOffsetSeconds)`; otherwise return the fixed zone as today.
4. `usRulesZone(std int) *time.Location`: the canonical table above, else a
   memoized POSIX-rule zone. POSIX sign is inverted (UTC−11 is `<-11>11`).
   Format abbreviations and offsets for non-whole-hour offsets correctly
   (for example `<-0930>9:30<-0830>`). On any error, return
   `time.FixedZone("", std)`.
5. Update the package comment to describe the new fallback.

Tests (table-driven where sensible), using coordinates from the survey:

- Okaloosa Island 8729547 (30.3914, −86.5932, NOAA −5) → `America/New_York`;
  2027-01-15 offset −5 h, 2027-07-01 offset −4 h.
- Dog Island 8728408 (29.8100, −84.5850, NOAA −6) → `America/Chicago`.
- North side 9462144 (52.6817, −170.7070, NOAA −9) → `America/Anchorage`.
- Nikolski 9462450 (52.9406, −168.8713, NOAA −10) → `America/Adak`.
- Stebbins 9468151 (63.5250, −162.2930, NOAA −11) → synthesized zone: −11 h on
  2027-01-15, −10 h on 2027-07-01; on 2027-03-14 local clock goes 01:59 → 03:00
  at 13:00Z; on 2027-11-07 back to −11 h at 12:00Z.
- Guantanamo Bay TEC4667 (19.9000, −75.1500, NOAA −4) → synthesized −4/−3.
- `usRulesZone` directly: each canonical offset returns its named zone; a
  half-hour offset (for example −9.5 h) builds a working DST zone; repeat calls
  return the same pointer.
- Unchanged behavior: Boston at −5 still `America/New_York`. The existing
  `TestForStation_FallbackOnMismatchedCorrection` (Boston coordinates, NOAA
  −8, a 3 h gap) must pass **unmodified**: the 2-hour guard keeps it fixed.
  Do not edit existing tests. Add a non-US mismatch test that still falls
  back to a fixed zone: Port Royal, Jamaica TEC4697 (17.9333, −76.8500,
  NOAA −6, lat/lon zone America/Jamaica).
- Mid-Pacific (30, −150) still a fixed zone.

## Task 2: Docs

- ADR 0038: in Decision → Fallback and in Consequences, say that US-zone
  fallbacks now get US DST rules at NOAA's offset (issue #23), with the
  canonical-name table and the POSIX fallback, and the Guantanamo / −11
  trade-off. Keep the rest of the ADR.
- This plan file stays as the record of the survey.
