# 0039: Firmware backs off failed fetches and rejects bad cached data

**Status:** Accepted

**Date:** 2026-11-29

## Context

Three problems showed up together in the firmware (issues #19, #20, #26).

- `loop()` retried a failed tide fetch on every pass, and each attempt can
  block for `WIFI_TIMEOUT`. With the radio busy and a battery in mind
  ([0032](0032-battery-power-budget.md)), that is a tight, power-hungry loop.
  The old restart-after-3-failures in `tryInitialDataLoad()` also rebooted the
  device every few minutes, which defeated any backoff.
- The saved tide cache trusted its `numExtremes` count, so a corrupt or foreign
  save could overrun `extremes[]` (#19).
- The hardware check found the cache saved nulls (#26). Two Arduino_JSON 0.2.2
  behaviors caused it, and the same behaviors made old caches look valid.

## Decision

- Fetch backoff (`src/services/FetchBackoff.h`, pure and host-tested): after a
  failure the next try waits 60 s, doubling each further consecutive failure,
  capped at 15 min. Success resets it. A failed Wi-Fi connect, a failed fetch,
  and a failed fetch during setup all count.
- After 8 failures in a row (about 1 h) the device logs the reason and restarts
  as a self-heal for a wedged Wi-Fi stack. This replaces the old
  restart-after-3, which rebooted every few minutes.
- Cache validation: a saved count that is not a whole number within the array,
  or any field that is missing, the wrong type, non-finite, or outside the
  32-bit `time_t` range (`isValidSavedEpoch`), rejects the whole cache. It is
  rejected, not clamped or patched, because a refetch is always safe and a
  half-trusted cache is not. `deserializeTideData` validates into locals and
  writes `tideData` only when everything is valid. Caches written by firmware
  older than #26 (`null` extremes) are rejected the same way.
- Arduino_JSON 0.2.2 pitfalls (#26):
  - Assigning a temporary `JSONVar` into a parent
    (`doc["k"] = makeObj()`) picks the move overload, which never links the
    value into the parent, so it is silently dropped. Bind it to a named
    variable first.
  - `operator[]` has no const overload, so on a `const JSONVar&`
    `j["key"]` compiles as the built-in subscript `"key"[(int)j]`. Pass
    `JSONVar` by value.

## Consequences

- A failing network costs one attempt per backoff step, at most every 15 min
  once capped, instead of continuously.
- The first boot after upgrading discards an old cache and refetches once.
- The pitfalls compile without warnings, so the rule lives in
  `firmware/CLAUDE.md`. The JSON glue itself is verified on hardware, because
  `JsonHelper` includes `Arduino.h`; the pure parts are host-tested
  ([0037](0037-firmware-host-unit-tests.md)).

## Platforms

firmware

## Source

Issues #19, #20, #26 and the PR that closes them.
