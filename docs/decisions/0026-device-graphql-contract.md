# 0026: The device is a thin GraphQL client and depends on fixed tide fields

**Status:** Accepted

**Date:** 2025-01-22

## Context

The API moved to GraphQL in this period
([0025](0025-graphql-api-with-gqlgen.md)). Devices are flashed by hand and
updated rarely, so they cannot follow API changes.

## Decision

- `firmware/src/services/TideService.cpp` POSTs a `GetTides` query to
  `TIDE_API_ENDPOINT` (set through the credentials template) with `stationId`,
  `startDateTime` and `endDateTime` (local-time ISO strings, a window of about
  12 hours).
- It reads `localTime`, `waterLevel`, `tideType`, `timeZoneOffsetSeconds`, and
  `extremes { type timestamp height }` (timestamps in milliseconds).
- Removing or renaming any of these breaks deployed devices. Additive changes
  are safe. The LED logic needs `extremes` to compute progress between the last
  and next extreme ([0031](0031-led-color-semantics.md)).
- The tide gauge ([0049](0049-gauge-round-display-firmware.md)) is a second
  client in `firmware/src/gauge/`. It POSTs to the same endpoint and also reads
  `predictions { timestamp localTime height }` (timestamps in milliseconds),
  `extremes { localTime }`, and
  `stations(lat: 0, lon: 0, limit: 5000) { id name state latitude timeZoneOffset }`.
  It relies on `limit: 5000` returning every station. The same rule applies:
  do not remove or rename these.
- The server owns tide prediction. The device does no tide computation.

**Note (2026-12-30):** since [0052](0052-gauge-offline-season.md) the gauge asks
for one week at a time, with 2 hours added at each end, for the current week and
up to 57 weeks ahead. The fields are the same. The API must keep answering for
dates that far ahead.

**Note (2026-12-31):** since [0053](0053-device-settings-by-private-link.md) the
gauge also reads `deviceSettings(key) { version station { id name state latitude
timeZoneOffset } screens intervalSeconds }`. Null must keep meaning "nothing
stored", and every failure must stay an error. The same rule applies: do not
remove or rename these.

## Alternatives rejected

- Computing tides on the device, or keeping the older REST endpoint: not
  pursued; the device stays a thin client.

## Platforms

firmware, backend

## Source

Summarized claude.ai project history: "Migrating API to GraphQL: Frontend and
Backend Changes" (2025-01-22).
