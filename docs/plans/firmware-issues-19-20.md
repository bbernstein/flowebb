# Plan: firmware issues #19, #20, #26, #27

Branch: `firmware/issues-19-20`. One PR closes all four issues
(#26 and #27 were found during the hardware check).

Spec: GitHub issues #19 and #20 (text quoted below), plus `firmware/CLAUDE.md`
and ADR 0037 (pure logic goes in host-testable code that never includes
`Arduino.h`).

## Global Constraints

- Work only inside `firmware/`, except this plan file.
- Pure, testable logic goes in files that do **not** include `Arduino.h`. A
  header-only helper needs no `build_src_filter` entry. A new `.cpp` must be
  added to `[env:native] build_src_filter` in `platformio.ini`.
- Host tests live in `firmware/test/native/<suite>/<suite>.cpp` and use Unity,
  following the style of `test/native/test_clock_sync/test_clock_sync.cpp`.
- Verify with `pio test -e native` (all suites pass) **and** `pio run` (the
  ESP32 image builds), both run from `firmware/`.
- Do not change the GraphQL request or the API fields the device reads.
- Never commit `src/config/wifi_credentials.h`. Never flash the device (the
  controller does the hardware check).
- `millis()` is a 32-bit `uint32_t` that wraps. Compare elapsed times with
  unsigned subtraction, as `ClockSync.h` does.

## Task 1: #19, validate the saved `numExtremes` before copying

Issue #19: `deserializeTideData` in `src/utils/JsonHelper.cpp` reads
`numExtremes` from JSON saved in Preferences and copies that many entries into
`tideData.extremes[MAX_EXTREMES]` (20) with no bounds check. Corrupt data or
data from a build with a larger `MAX_EXTREMES` overruns the array. "Treat a bad
value as no cached data (forcing a refetch). Put the check in a pure helper so
it can be unit-tested."

Ruling: reject a bad count (return false), don't clamp it. A rejected cache
just triggers a refetch, which is always safe.

### 1a. Pure helper in `src/models/TideExtreme.h` / `TideExtreme.cpp`

Add the declaration to `TideExtreme.h`:

```cpp
// True when `saved`, the numExtremes value read back from Preferences, is a
// whole number in [0, min(maxExtremes, arrayLen)]. `saved` is a double because
// the JSON value may be anything: NaN, fractional, huge or negative. Callers
// treat false as "no cached data" so the device refetches.
bool isValidSavedExtremeCount(double saved, int arrayLen, int maxExtremes);
```

And the definition to `TideExtreme.cpp` (add `#include <cmath>` if missing):

```cpp
bool isValidSavedExtremeCount(double saved, int arrayLen, int maxExtremes) {
    if (!std::isfinite(saved) || saved < 0 || saved != std::floor(saved)) {
        return false;
    }
    if (arrayLen < 0 || maxExtremes < 0) return false;
    int limit = arrayLen < maxExtremes ? arrayLen : maxExtremes;
    return saved <= limit;
}
```

### 1b. Use it in `JsonHelper::deserializeTideData`

Validate **before** writing any field of `tideData`. On failure set
`tideData.numExtremes = 0` and return false. Replace the body after the
`JSON.typeof(tideJson) == "undefined"` check with:

```cpp
    // Validate the extremes count before touching tideData: a corrupt or
    // foreign save must not overrun extremes[] (issue #19).
    JSONVar extremesArray = tideJson["extremes"];
    int arrayLen = JSON.typeof(extremesArray) == "array" ? extremesArray.length() : 0;
    JSONVar savedCount = tideJson["numExtremes"];
    double saved = JSON.typeof(savedCount) == "number" ? (double)savedCount : -1.0;
    if (!isValidSavedExtremeCount(saved, arrayLen, MAX_EXTREMES)) {
        tideData.numExtremes = 0;
        return false;
    }

    // Load basic data
    tideData.type = (const char*)tideJson["type"];
    tideData.currentHeight = (double)tideJson["currentHeight"];
    tideData.lastUpdateTime = (unsigned long)((double)tideJson["lastUpdateTime"]);

    // Load current extreme
    deserializeExtreme(tideJson["current"], tideData.current);

    // Load future extremes
    tideData.numExtremes = (int)saved;
    for (int i = 0; i < tideData.numExtremes; i++) {
        deserializeExtreme(extremesArray[i], tideData.extremes[i]);
    }

    return true;
```

Keep the existing `jsonString.length() == 0` and parse checks above it.

### 1c. Tests: new suite `test/native/test_saved_extremes/test_saved_extremes.cpp`

Include `models/TideExtreme.h` and `<cmath>`. Cases (max 20 unless noted):

- `0` with arrayLen 0 → true (empty cache is valid; needsUpdate refetches)
- `3` with arrayLen 3 → true
- `20` with arrayLen 20 → true (exactly at the limit)
- `21` with arrayLen 25 → false (larger MAX_EXTREMES build)
- `5` with arrayLen 3 → false (count exceeds array: partial write)
- `-1` → false
- `2.5` → false
- `NAN` → false, `INFINITY` → false
- `1e12` with arrayLen 20 → false (huge value must not be cast to int)
- arrayLen `-1` → false

## Task 2: #20, back off fetch retries in `loop()`

Issue #20: once the clock is set and `tideData.needsUpdate(now)` is true,
`loop()` in `src/main.cpp` calls `WiFiService::connect()` on every pass. With
Wi-Fi down each attempt blocks for `WIFI_TIMEOUT` (30 s), the LED redraws only
about every 30 s, the radio never rests, and the battery drains (ADR 0032).
"Give fetch attempts a similar backoff, ideally with the decision in a pure,
tested helper."

Rulings:
- Exponential backoff: after the first failed attempt wait 60 s, then double
  (120, 240, 480 s), capped at 15 min. Reset on success. Cost if wrong: a
  recovered network is noticed up to 15 min late.
- A failed attempt is either a failed `WiFiService::connect()` or a failed
  `TideService::fetchTideData()`. Both count.
- The old "restart after 3 failed fetches" in `loop()` would reboot every few
  minutes and defeat the backoff. Replace it: restart after
  `FETCH_FAILURES_BEFORE_RESTART` (8) consecutive failures, about 1 h of
  failing, which keeps a self-heal for a wedged Wi-Fi stack. `retryCount` stays
  only for `tryInitialDataLoad()` in setup.

### 2a. New header-only helper `src/services/FetchBackoff.h`

```cpp
#pragma once
// Hardware-independent fetch-retry backoff for loop() (issue #20). No
// Arduino.h, so host unit tests in test/native/ can include it.
#include <cstdint>

// First retry waits FETCH_RETRY_BASE_MS after a failure; each further
// consecutive failure doubles the wait, up to FETCH_RETRY_MAX_MS. Each attempt
// can block for up to WIFI_TIMEOUT, so the radio needs the rest.
const uint32_t FETCH_RETRY_BASE_MS = 60000;    // 1 min
const uint32_t FETCH_RETRY_MAX_MS = 900000;    // 15 min
// After this many consecutive failures (about an hour) loop() reboots, as a
// self-heal for a wedged Wi-Fi stack.
const uint8_t FETCH_FAILURES_BEFORE_RESTART = 8;

struct FetchBackoffState {
    uint8_t failures = 0;        // consecutive failed attempts (saturates)
    uint32_t lastFailureMs = 0;  // millis() at the end of the last failure
};

// Wait required after `failures` consecutive failures: 0 for none, else
// base * 2^(failures-1), capped at maxMs. Never overflows.
inline uint32_t fetchRetryDelayMs(uint8_t failures, uint32_t baseMs, uint32_t maxMs) {
    if (failures == 0) return 0;
    uint32_t delay = baseMs;
    for (uint8_t i = 1; i < failures && delay < maxMs; i++) {
        delay = delay > maxMs / 2 ? maxMs : delay * 2;
    }
    return delay < maxMs ? delay : maxMs;
}

// True when no failure is pending, or the backoff since the last failure has
// elapsed. Unsigned subtraction handles millis() wraparound.
inline bool shouldAttemptFetch(const FetchBackoffState& s, uint32_t nowMs) {
    if (s.failures == 0) return true;
    uint32_t wait = fetchRetryDelayMs(s.failures, FETCH_RETRY_BASE_MS, FETCH_RETRY_MAX_MS);
    return (uint32_t)(nowMs - s.lastFailureMs) >= wait;
}

inline void recordFetchFailure(FetchBackoffState& s, uint32_t nowMs) {
    if (s.failures < UINT8_MAX) s.failures++;
    s.lastFailureMs = nowMs;
}

inline void recordFetchSuccess(FetchBackoffState& s) {
    s.failures = 0;
    s.lastFailureMs = 0;
}

inline bool shouldRestartAfterFetchFailures(const FetchBackoffState& s) {
    return s.failures >= FETCH_FAILURES_BEFORE_RESTART;
}
```

### 2b. Wire it into `loop()` in `src/main.cpp`

- `#include "services/FetchBackoff.h"` and add a global
  `FetchBackoffState fetchBackoff;` next to `clockSync`.
- Gate the fetch: `bool fetchData = clockSet && tideData.needsUpdate(now) &&
  shouldAttemptFetch(fetchBackoff, millis());`. Apply the same gate where
  `fetchData` is recomputed after the NTP sync.
- Track whether this pass wanted a fetch before connecting
  (`bool wantedFetch = fetchData;` right before `WiFiService::connect()`). If
  connect fails and `wantedFetch` is true, call
  `recordFetchFailure(fetchBackoff, millis())`.
- On fetch success: `recordFetchSuccess(fetchBackoff)` (and keep
  `retryCount = 0`).
- On fetch failure: `recordFetchFailure(fetchBackoff, millis())`, then
  `if (shouldRestartAfterFetchFailures(fetchBackoff)) ESP.restart();`. Remove
  `if (++retryCount >= 3) ESP.restart();` from `loop()`.
- Record failures after the attempt finishes (measure from the end, as the
  clock-sync path does), so the radio rests the full delay.
- When `ENABLE_DEBUG_PRINTS`, print the failure count and the next delay in
  seconds after each failure, e.g.
  `Fetch failed (3 in a row), next try in 240 s`.

### 2c. Tests: new suite `test/native/test_fetch_backoff/test_fetch_backoff.cpp`

- No failures → `shouldAttemptFetch` true at any `nowMs`; delay 0.
- Delay sequence for failures 1..6: 60000, 120000, 240000, 480000, 900000,
  900000 (capped).
- `fetchRetryDelayMs(255, ...)` == 900000 (saturated count, no overflow).
- After one failure at t=1000: false at 1000 and at 1000+59999, true at
  1000+60000.
- After two failures (second at t): false at t+119999, true at t+120000.
- Wraparound: failure at 0xFFFFFFF0 → false at 0x10, true at
  0xFFFFFFF0 + 60000 (as uint32_t).
- `recordFetchSuccess` resets: attempt allowed immediately afterward.
- `failures` saturates at 255 (record 300 failures).
- `shouldRestartAfterFetchFailures`: false at 7, true at 8.

### 2d. Docs

Update the `firmware/CLAUDE.md` sentence listing what the native env compiles
so it mentions header-only `src/services/FetchBackoff.h` beside `ClockSync.h`.

## Task 3: #26, the saved cache must keep its extremes

Found during the hardware check. `JsonHelper::serializeTideData` saves
`"current":null` and `"extremes":[null, ...]`. Cause (Arduino_JSON 0.2.2):
`x["k"] = serializeExtreme(...)` assigns a temporary, so
`JSONVar::operator=(JSONVar&&)` runs. It swaps the handle's pointers and never
updates the parent document. `operator=(const JSONVar&)` duplicates the value
into the parent, which is correct. Fix: assign only named JSONVars.

In `src/utils/JsonHelper.cpp`, `serializeTideData`, replace the current-extreme
and extremes-array block with:

```cpp
    // Arduino_JSON quirk (#26): assigning a temporary JSONVar picks the move
    // overload, which never links the value into the parent, so the saved
    // JSON held nulls. Assign named JSONVars so the copy overload runs.
    JSONVar current = serializeExtreme(tideData.current);
    tideJson["current"] = current;

    JSONVar extremesArray = JSON.parse("[]");
    for (int i = 0; i < tideData.numExtremes; i++) {
        JSONVar extreme = serializeExtreme(tideData.extremes[i]);
        extremesArray[i] = extreme;
    }
    tideJson["extremes"] = extremesArray;
    tideJson["numExtremes"] = tideData.numExtremes;
```

Change nothing else. This is Arduino glue with no host test, so the controller
verifies it on hardware: a save, then a reboot, must log "Using saved tide data".
Run `pio test -e native` and `pio run`.

## Task 4: #27, never hang boot waiting for a USB host

Found during the hardware check. With `ARDUINO_USB_CDC_ON_BOOT=1`, `Serial` is
HWCDC, and `!Serial` stays true until a host opens the native USB port.
`setup()` has `while (!Serial) delay(100);`, so a battery boot hangs forever.
This was reproduced on hardware.

- In `src/config/config.h`, under "Debug configuration", add:
  `const unsigned long SERIAL_WAIT_MS = 2000;  // max wait for a USB serial host at boot`
- In `src/main.cpp` `setup()`, replace `while (!Serial) delay(100);  // Wait for Serial to be ready` with:

```cpp
        // Bounded (#27): with USB CDC, !Serial stays true until a host opens
        // the port, so an unbounded wait hangs a battery boot forever.
        unsigned long serialWaitStart = millis();
        while (!Serial && millis() - serialWaitStart < SERIAL_WAIT_MS) {
            delay(10);
        }
```

Change nothing else. This is Arduino glue with no host test, so the controller
verifies it on hardware: the default build, with no USB host, must join Wi-Fi.
Run `pio test -e native` and `pio run`.

## Hardware check (controller, after all tasks)

Build with `PLATFORMIO_BUILD_FLAGS="-UARDUINO_USB_CDC_ON_BOOT
-DARDUINO_USB_CDC_ON_BOOT=0"` so Serial goes to the UART bridge that is
connected, then flash and capture serial:

1. Normal boot: fetches, saves, and the LED loop runs.
2. #19: a temporary uncommitted local hack writes a saved JSON with
   `numExtremes: 999` before the load. Expect "Failed to parse saved tide
   data", then a fetch, and no crash.
3. #20: temporarily point the gitignored `wifi_credentials.h` endpoint at a
   bad path. Expect failures logged at about 60, 120, and 240 s, with the loop
   still running between them.
4. Restore everything and flash the clean branch build.
