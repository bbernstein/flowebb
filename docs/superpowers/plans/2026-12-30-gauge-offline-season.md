# Gauge Offline Season Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The tide gauge shows correct tides for about 13 months with no connection, and recovers by itself.

**Architecture:** Tides are stored in flash as one small file per 7-day block (Unix week). A background task downloads one week at a time; `loop()` alone writes flash, picks the next week and builds the in-memory `TideSeries` the screens already use. All decisions (format, what to fetch, when to retry, clock encoding, which view) are pure code in `src/gauge/core/`.

**Tech Stack:** ESP32-S3, Arduino core 2.0.17 through PlatformIO (`espressif32@6.9.0`), LittleFS, FreeRTOS, ArduinoJson 7, Unity native tests.

**Spec:** `docs/superpowers/specs/2026-12-30-gauge-offline-season-design.md`

## Global Constraints

- Work on branch `firmware/gauge-offline-season`, never `main`. Run commands from `firmware/`.
- `src/gauge/core/` has no `Arduino.h` or LovyanGFX includes. Gauge code compiles as C++11; native tests are C++17.
- Do not change the LED device, `src/services/FetchBackoff.h`, the API, the partition table or the `espressif32@6.9.0` pin.
- Never log or print the pairing PIN, Wi-Fi name or Wi-Fi password.
- Never flash a board without the owner's OK for that flash.
- Heights are feet, stored as hundredths in `int16_t`. Weeks are `floor(unixSeconds / 604800)`.
- Keep 58 weeks: the current one and 57 ahead. Refresh one week every 12 hours, which replaces all of them about monthly.
- Existing tests may change only where a task lists them under "Existing tests that change". Any other failing test: stop and ask the owner.
- Every task ends with `pio test -e native` all passing, and tasks 5 to 9 also with `pio run -e gauge` and `pio run` succeeding.

## Review Focus

1. **Flash storage can't be mounted or a write fails:** tides still show from memory, with no endless downloading (Tasks 2, 5).
2. **One week always fails at the API:** the other weeks still download and refresh (Task 2).
3. **A file is cut short or damaged:** it is treated as missing and fetched again, never drawn (Task 1).
4. **The clock jumps backwards or the clock module holds nonsense:** no crash, no endless fetching, no wrong time shown as right (Tasks 2, 4).
5. **The station changes while a week is downloading:** the old station's answer is thrown away (Tasks 1, 7).

## Files

| File (under `firmware/`) | Responsibility |
|---|---|
| `src/gauge/core/TideWeek.{h,cpp}` | one week of tides: from/to `TideSeries`, to/from bytes |
| `src/gauge/core/WeekPlan.{h,cpp}` | which week to fetch next |
| `src/gauge/core/RetryTiming.{h,cpp}` | waits after failures; Wi-Fi rejoin and radio restart timing |
| `src/gauge/core/RtcTime.{h,cpp}` | DS3231 register bytes to/from Unix time |
| `src/gauge/TideStore.{h,cpp}` | week files in LittleFS, plus the weeks around now in memory |
| `src/gauge/TideFetcher.{h,cpp}` | the background download task |
| `src/gauge/RtcClock.{h,cpp}` | talks to the optional clock module |
| Modified | `core/TideSeries.*`, `core/View.*`, `TideClient.*`, `WifiSetup.*`, `SettingsStore.*`, `main.cpp` |

---

### Task 1: One week of tides as bytes

**Files:** Create `src/gauge/core/TideWeek.{h,cpp}`, `test/native/test_gauge_tide_week/test_gauge_tide_week.cpp`.

**Interfaces — Produces:**

```cpp
constexpr int64_t WEEK_S = 604800;
constexpr int WEEK_SLOTS = 1680;            // every 360 s
constexpr int16_t NO_HEIGHT = INT16_MIN;
int32_t weekOf(int64_t t);                  // floor, also for t < 0

struct WeekTurn { uint32_t second; int16_t height; bool high; };  // second within the week
struct TideWeek {
    std::string stationId;
    int32_t week = 0;
    int64_t fetchedAt = 0;
    int32_t offsetBefore = 0, offsetAfter = 0;  // station UTC offsets
    uint16_t offsetChangeSlot = WEEK_SLOTS;     // first slot using offsetAfter
    std::vector<int16_t> heights;               // WEEK_SLOTS long
    std::vector<WeekTurn> turns;
    bool complete() const;                      // no NO_HEIGHT
};
// False if the series has no height at all inside the week.
bool weekFromSeries(const TideSeries&, int32_t week, TideWeek& out);
std::string encodeWeek(const TideWeek&);
bool decodeWeek(const uint8_t* data, size_t len, TideWeek& out);  // false leaves out untouched
// Joins weeks of one station, in any order, keeping only [from, to].
TideSeries seriesFromWeeks(const std::vector<TideWeek>&, int64_t from, int64_t to);
```

Heights are resampled with `heightAt` at each slot, so odd timestamps are handled and holes become `NO_HEIGHT`. `seriesFromWeeks` leaves out `NO_HEIGHT` slots and sets `fetchedAt` to the newest of its weeks. Bytes: magic `FEW1`, little-endian fields written one by one (never a struct copy), CRC-32 (polynomial 0xEDB88320) of everything before it as the last 4 bytes. `decodeWeek` rejects wrong magic, CRC, slot count or trailing bytes.

- [ ] **Step 1: Write failing tests**, using a helper that builds a `TideSeries` with a point every 360 s from 2 hours before the week to 2 hours after, height `3 * sin(t / 7000.0)`:
  - `test_week_of`: `weekOf(0)==0`, `weekOf(604799)==0`, `weekOf(604800)==1`, `weekOf(-1)==-1`.
  - `test_round_trip`: series to week to bytes to week to series; every point in the week within 0.0051 ft; turns keep time, `high` and height; station and `fetchedAt` equal.
  - `test_encoded_size_fits_one_flash_block`: with 28 turns, `encodeWeek(w).size() < 4096`.
  - `test_clock_change_inside_the_week`: offsets -18000 before slot 700 and -14400 from it; after a round trip `offsetAt` one slot each side returns those values.
  - `test_hole_stays_a_hole`: remove one day of points; `complete()` is false and `heightAt` in the hole is NAN after a round trip.
  - `test_damaged_bytes_are_refused`: every truncation length, one flipped byte at each position, and one extra byte all return false and leave `out.stationId == "keep"`.
  - `test_two_weeks_join`: with weeks W and W+1, `heightAt` is a number at every minute from 3 hours before the boundary to 3 hours after.
  - `test_other_stations_week_is_left_out`: joining weeks of two stations keeps only those matching the first one's `stationId`.
- [ ] **Step 2:** `pio test -e native -f native/test_gauge_tide_week`. Expected: fails to build, `TideWeek.h` not found.
- [ ] **Step 3: Implement** the interface above.
- [ ] **Step 4:** Run it again. Expected: 8 tests pass.
- [ ] **Step 5: Commit** `firmware: store a week of gauge tides as a compact checked record`.

### Task 2: Which week to fetch, and when

**Files:** Create `src/gauge/core/WeekPlan.{h,cpp}`, `src/gauge/core/RetryTiming.{h,cpp}`, `test/native/test_gauge_week_plan/test_gauge_week_plan.cpp`, `test/native/test_gauge_retry_timing/test_gauge_retry_timing.cpp`.

**Interfaces — Produces:**

```cpp
constexpr int WEEKS_AHEAD = 57;
constexpr int64_t REFRESH_EVERY_S = 12 * 3600;
struct WeekInfo { int32_t week; int64_t fetchedAt; bool complete; };
constexpr int32_t NO_WEEK = INT32_MIN;
// weeksAhead is WEEKS_AHEAD, or 1 when flash can't be used.
int32_t nextWeek(const std::vector<WeekInfo>& have, int64_t now, int weeksAhead, uint32_t failures);
int64_t newestFetch(const std::vector<WeekInfo>&);  // 0 if empty

// `random` is any 32-bit value. Result is 50% to 100% of min(60 s * 2^(failures-1), 1 h); 0 for 0 failures.
uint32_t fetchWaitMs(uint32_t failures, uint32_t random);
uint32_t wifiRetryMs(uint32_t offlineMs);  // 30000 below 600000, else 300000
bool radioRestartDue(uint32_t sinceContactMs, uint32_t sinceRestartMs);  // both >= 86400000
```

`nextWeek` builds one ordered candidate list and returns `list[failures % list.size()]`, so a week that always fails can't block the rest:
1. missing weeks, nearest first, from the current one up to but not including the farthest;
2. the current and next week if stored but incomplete;
3. if `now - newestFetch >= REFRESH_EVERY_S` or `newestFetch > now`: the farthest week if missing, else the week with the oldest `fetchedAt`, counting a `fetchedAt` in the future as oldest.

The farthest week waits for the 12-hour turn on purpose: all gauges cross into a new Unix week at the same moment.

- [ ] **Step 1: Write failing tests.** Plan tests: empty store gives the current week; then the next, and so on up to 56 ahead; all but the farthest stored and just fetched gives `NO_WEEK`; the same 12 hours later gives the farthest; full store fetched `REFRESH_EVERY_S - 1` ago gives `NO_WEEK`, at `REFRESH_EVERY_S` the oldest; an incomplete current week comes before refreshing; weeks 3 and 5 missing with `failures` 0, 1, 2 gives 3, 5, 3; all `fetchedAt` one day in the future ends in `NO_WEEK` after at most 58 simulated fetches at `now`; `weeksAhead == 1` with only the current week stored gives `NO_WEEK` until 12 hours pass; weeks before the current one are ignored. Simulating 30 days of fetches from a full store refetches every week at least once. Timing tests: `fetchWaitMs(0, r) == 0`; for failures 1, 2, 7, 1000 and `random` 0 and `UINT32_MAX`, the result is within 50% to 100% of 60000, 120000, 3600000, 3600000; boundaries of `wifiRetryMs` at 599999 and 600000; `radioRestartDue` false if either value is 86399999.
- [ ] **Step 2:** Run both suites. Expected: fail to build.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run both suites. Expected: pass.
- [ ] **Step 5: Commit** `firmware: plan gauge tide downloads and never-ending retries`.

### Task 3: Screens while offline

**Files:** Modify `src/gauge/core/View.{h,cpp}`, `src/gauge/core/TideSeries.{h,cpp}`, `src/gauge/main.cpp`; tests `test_gauge_view`, `test_gauge_tide_series`.

**Interfaces — Produces:** new `View::NeedsInternet`; `isStale` true when `now - fetchedAt > 30 * 86400`.

`chooseView` changes only these rules:
- Not online, and never online since power-up or no station: if `hasStation && clockSet && anyScreenReady`, `Screens`; otherwise `Joining`, then `CantJoin` at 30 s as today.
- Clock not set, after the settings reminder: `GettingTime` until `sinceFirstOnlineMs` reaches 120000, then `NeedsInternet`.

`main.cpp` draws `NeedsInternet` as `message(canvas, "Can't get the time", "Needs the internet", "Trying again")`.

**Existing tests that change** (approved with this plan):
- `test_never_online_joins_then_cant_join`: add `in.anyScreenReady = false`.
- `test_stale_after_24_hours`: becomes `test_stale_after_30_days`, same two assertions at `30 * 86400` and one second later.

- [ ] **Step 1: Write failing tests:** `test_never_online_with_saved_tides_shows_screens` (offline 5 s and 600 s), `test_never_online_without_clock_cant_join` (clock unset, 30 s), `test_no_time_after_two_minutes_needs_internet` (119999 gives `GettingTime`, 120000 gives `NeedsInternet`), and the two changes above.
- [ ] **Step 2:** `pio test -e native -f native/test_gauge_view -f native/test_gauge_tide_series`. Expected: fail.
- [ ] **Step 3: Implement.** Do not touch `needsRefresh` yet; Task 7 removes it.
- [ ] **Step 4:** Run again, then `pio run -e gauge`. Expected: pass.
- [ ] **Step 5: Commit** `firmware: gauge shows saved tides without Wi-Fi`.

### Task 4: The optional clock module

**Files:** Create `src/gauge/core/RtcTime.{h,cpp}`, `src/gauge/RtcClock.{h,cpp}`, `test/native/test_gauge_rtc_time/test_gauge_rtc_time.cpp`. Modify `src/gauge/main.cpp`, and `core/TideSeries.{h,cpp}` to expose its date arithmetic.

**Interfaces — Produces:**

```cpp
// core/TideSeries.h: move these two out of the anonymous namespace
int64_t daysFromCivil(int64_t y, int m, int d);
void civilFromDays(int64_t z, int64_t& y, int& m, int& d);

// core/RtcTime.h: DS3231 registers 0x00-0x06, UTC, 24-hour mode, years 2000-2099
bool rtcDecode(const uint8_t regs[7], uint8_t status, int64_t& utc);
void rtcEncode(int64_t utc, uint8_t regs[7]);

namespace RtcClock {      // Wire on SDA 6, SCL 7, address 0x68
void begin();             // sets the system clock if the module has a good time
void loop();              // after each internet time sync, writes it to the module
}
```

`rtcDecode` returns false if status bit 7 (its power failed) is set, any digit is not valid BCD, a field is out of range, or the time is not after 1700000000. After writing the time, clear only bit 7 of register 0x0F. `RtcClock::begin()` prints "Clock module: found", "not found" or "found, time not set". Use `sntp_set_time_sync_notification_cb` to set a flag that `loop()` reads; no I2C in the callback. With no module, `loop()` does nothing. Call `begin()` in `setup()` after `lcd.init()`, and `loop()` on every pass.

- [ ] **Step 1: Write failing tests:** encode 1797411600 gives `{0x00,0x00,0x09,0x04,0x16,0x12,0x26}` (Wednesday is day 4, Sunday is 1); round trip for that value, 2028-02-29T23:59:59Z and 2099-12-31T23:59:59Z; false for status `0x80`, all `0xFF`, all `0x00`, and month `0x13`; status `0x08` is accepted.
- [ ] **Step 2:** Run the suite. Expected: fails to build.
- [ ] **Step 3: Implement** both parts.
- [ ] **Step 4:** `pio test -e native` and `pio run -e gauge`. Expected: pass.
- [ ] **Step 5: Commit** `firmware: gauge keeps time through power cuts with an optional DS3231`.

### Task 5: Week files in flash

**Files:** Create `src/gauge/TideStore.{h,cpp}`. Modify `src/gauge/core/WeekPlan.{h,cpp}` and its test for the pure rule below.

**Interfaces — Consumes:** Tasks 1 and 2. **Produces:**

```cpp
// core/WeekPlan.h: a patchy answer never replaces a complete week
bool shouldReplace(const WeekInfo* stored, bool newComplete);

namespace TideStore {     // call only from setup() and loop()
void begin(const std::string& stationId, int64_t now);
void useStation(const std::string& stationId);   // another station: deletes all files
bool save(const TideWeek&, int64_t now);         // false if flash failed; memory is still updated
const std::vector<WeekInfo>& weeks();
int weeksAhead();                                // WEEKS_AHEAD, or 1 if flash can't be used
TideSeries around(int64_t now);                  // now - 13 h to now + 49 h
}
```

- Mount with `LittleFS.begin(true)`; the default label `spiffs` matches the unused partition. Files are `/w<week>.bin`. Save writes `/new.tmp`, checks the byte count, closes it, then renames over the old file. Remove a leftover `/new.tmp` in `begin()`.
- `begin()` reads and checks every file, deletes damaged ones and other stations', and builds the index. With the clock unset it deletes nothing for age. `save()` deletes weeks before the one containing `now - 13 h`.
- The weeks covering `now - 13 h` to `now + 49 h` stay in memory whether or not flash works. `around()` reloads them when `now` reaches another week, and sets `fetchedAt` to `newestFetch(weeks())`, so the amber warning means "no contact", not "old file".
- A failed mount or write makes `weeksAhead()` return 1 until restart, and prints one line.

- [ ] **Step 1: Write failing tests** for `shouldReplace`: null gives true; a complete stored week gives true only for a complete new one; an incomplete stored week gives true for both.
- [ ] **Step 2:** Run. Expected: fails to build. **Step 3: Implement** both. **Step 4:** Run tests and both builds. Expected: pass.
- [ ] **Step 5: Commit** `firmware: keep gauge tide weeks in flash`.

### Task 6: Download in the background

**Files:** Create `src/gauge/TideFetcher.{h,cpp}`. Modify `src/gauge/TideClient.{h,cpp}`, `src/gauge/core/TideSeries.{h,cpp}` and its test.

**Interfaces — Produces:**

```cpp
// core/TideSeries.h, replacing tidesRequestBody(stationId, now, offset)
std::string tidesRequestBody(const std::string& stationId, int64_t from, int64_t to, int32_t offset);
// TideClient.h, replacing fetch(). Asks for the week with 2 hours added at each end.
ParseResult fetchWeek(const Station&, int32_t week, int64_t now, TideWeek& out);

namespace TideFetcher {
struct Result { std::string stationId; int32_t week; ParseResult result; TideWeek data; };
bool begin();                                              // starts the task
bool start(const Station&, int32_t week, int64_t now);     // false if busy
bool busy();
bool take(Result& out);                                    // true once per finished download
}
```

- One FreeRTOS task on core 0, priority 1, 16 KB stack, waiting on a queue. It never touches flash, settings, `tides` or the screen.
- One mutex in `TideClient` allows one secure connection at a time. `streamStations` waits up to 15 s for it, then returns false before `onStart`, which the settings page already shows as "Couldn't load the station list" with "Try again".
- A download whose series has no height in the week returns `NoData`.

**Existing test that changes:** `test_request_window` passes `NOW - 13 * 3600, NOW + 49 * 3600, EST`; its assertions stay the same.

- [ ] **Step 1:** Update that test and add `test_request_for_a_week`: from `weekOf(NOW) * WEEK_S - 7200` with offset -18000 gives the matching local start and end text. Run. Expected: fails to build.
- [ ] **Step 2: Implement.** Keep `main.cpp` building by calling `fetchWeek` directly for now.
- [ ] **Step 3:** Run tests and both builds. Expected: pass.
- [ ] **Step 4: Commit** `firmware: download gauge tides off the drawing loop`.

### Task 7: Put it together

**Files:** Modify `src/gauge/main.cpp`, `src/gauge/WifiSetup.{h,cpp}`, `src/gauge/core/TideSeries.{h,cpp}` and its test.

**Interfaces — Consumes:** everything above. **Produces:** `void WifiSetup::restartRadio();`

- `setup()`: `TideStore::begin` after settings load, so tides show before Wi-Fi if the clock is right. `TideFetcher::begin()` after it.
- Replace `refreshTides`. Each pass after the first 10 seconds:
  1. `take()` a result. If its station is no longer the chosen one, drop it. On `Ok`, apply `shouldReplace`, save, rebuild `tides`. A complete week resets the failure count; a patchy one or any error adds one and sets the wait to `fetchWaitMs(failures, esp_random())`. Set `tideTried` and `redrawNow`.
  2. If online, clock set, station chosen, not busy, wait over, and at least 5 s since the last download ended, `start(nextWeek(...))`.
- Rebuild `tides` with `TideStore::around(now)` hourly, after each save, and when the clock is first set.
- `applySettings` with another station also calls `TideStore::useStation` and resets the failure count.
- Any `Ok`, `NoData` or `ApiError` result counts as contact. With a station chosen and not pairing, when `radioRestartDue(...)`, call `restartRadio()`: Wi-Fi off, on, join with the saved network, start mDNS again. It must not restart the chip or lose the time. Track both durations with `ElapsedMs`.
- `WifiSetup::loop()` uses `wifiRetryMs(offline.ms())` in place of `RETRY_MS`.
- `logHealth` also prints the number of stored weeks and hours since contact.
- Remove `needsRefresh` and `TideClient::fetch`.

**Existing tests that change:** delete `test_refresh_rule`, `test_refresh_inside_a_hole_waits_fifteen_minutes` and `test_refresh_when_the_clock_stepped_back`, plus the `needsRefresh` line in the test at line 325. They cover the removed function; Task 2's tests cover the new rules.

- [ ] **Step 1: Implement**, moving any decision that needs no hardware into `core/` with a test.
- [ ] **Step 2:** `grep -rn needsRefresh src test`. Expected: nothing. Run tests and both builds. Expected: pass.
- [ ] **Step 3: Commit** `firmware: gauge runs from 13 months of stored tides`.

### Task 8: Power flickers no longer lose the Wi-Fi

**Files:** Modify `src/gauge/WifiSetup.{h,cpp}`, `src/gauge/SettingsStore.{h,cpp}`, `src/gauge/main.cpp`, `src/gauge/core/RetryTiming.{h,cpp}` and its test.

**Interfaces — Produces:**

```cpp
constexpr uint32_t PAIRING_LIMIT_MS = 15 * 60 * 1000;
bool pairingOver(bool hasOldWifi, uint32_t sinceLastAttemptMs);  // core/RetryTiming.h

namespace WifiSetup { void pairAgainAndRestart(); }  // keeps the old network; does not return
```

- `pairAgainAndRestart()` copies the driver's saved station config into the `gauge` flash namespace as a blob, checks it was written, then does what `forgetAndRestart()` does. If there is no saved network or the copy fails, it restarts without clearing anything.
- Three quick restarts call this one, with the message "Set up Wi-Fi", "or wait 15 minutes". The page button and holding BOOT keep `forgetAndRestart()`, which also deletes the copy: someone is there and asked for it.
- While pairing with a copy present, count time since pairing began or since Wi-Fi details last arrived. When `pairingOver`, write the copy back to the driver, delete it only after that succeeded, and restart.
- When a new network is joined and pairing has ended, delete the copy.
- A power cut at any point leaves the copy, so the next start pairs for up to 15 minutes and then goes back.

- [ ] **Step 1: Write failing tests:** `pairingOver(true, 899999)` false, `(true, 900000)` true, `(false, UINT32_MAX)` false. Run. Expected: fails to build.
- [ ] **Step 2: Implement.** `onPowerUp` and its tests don't change.
- [ ] **Step 3:** Run tests and both builds. Expected: pass. Check with `grep -n 'Serial' src/gauge/WifiSetup.cpp` that no network name or password is printed.
- [ ] **Step 4: Commit** `firmware: quick restarts keep the old gauge Wi-Fi for when nobody pairs`.

### Task 9: Docs and board checks

**Files:** Create `docs/decisions/0052-gauge-offline-season.md`. Modify `docs/decisions/0049-gauge-round-display-firmware.md` (note what 0052 replaces: tide data, quick restarts, blocking fetch), `docs/decisions/0026-device-graphql-contract.md` (week-long windows up to 57 weeks ahead), `firmware/README.md`, `firmware/CLAUDE.md`, `docs/architecture.md`.

- [ ] **Step 1: Write the docs.** The README covers offline behavior, the amber time, "Can't get the time", the 15-minute pairing return, and wiring the clock module (3V3, GND, SDA GPIO6, SCL GPIO7), marked "not yet tried on a board; check the schematic first".
- [ ] **Step 2:** `bash scripts/check-repo-rules.sh` from the repo root. Expected: passes.
- [ ] **Step 3: Commit** `docs: record how the gauge runs offline for a season`.
- [ ] **Step 4: Ask the owner for the OK to flash**, then check and record in ADR 0052, saying plainly what was not tested:
  - the first fill reaches 57 weeks, then 58 after 12 hours; time taken, lowest free heap, stack left; the screen keeps moving meanwhile;
  - power cut during the fill continues without starting over;
  - power-up with the router off, with and without a clock module: saved tides, or "Can't join Wi-Fi";
  - router on but no internet at power-up; internet back again;
  - three quick restarts, then nobody pairs: back on the old Wi-Fi after 15 minutes; the same with new pairing;
  - changing station during a download;
  - a week offline, comparing the clock with a phone at the end.

## Order and size

Tasks 1 to 4 don't depend on each other's results, except that 2 to 4 all build on the same test setup. Task 5 needs 1 and 2, 6 needs 1, 7 needs all, 8 needs 7. One firmware PR; merging it deploys nothing. The clock module checks wait until there is one.
