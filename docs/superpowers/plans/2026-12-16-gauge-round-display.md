# Gauge Round Display Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task (the owner's standing choice; don't ask). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Firmware for the tide gauge's round screen: Bluetooth Wi-Fi setup, a settings page served by the device (station, screens, interval), and Tide and Moon screens.

**Architecture:** A second PlatformIO env, `gauge`, in `firmware/`, with its code under `firmware/src/gauge/`. Every decision (parsing, moon, settings rules, what to show) is in pure C++ under `gauge/core/`, tested on the Mac. Thin Arduino files do the drawing, Wi-Fi, HTTP and flash storage, and `main.cpp` wires them together.

**Tech Stack:** PlatformIO `espressif32@6.9.0` (Arduino core 2.0.17), LovyanGFX, ArduinoJson 7, core libraries WiFiProv / WebServer / ESPmDNS / Preferences, Unity native tests, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-16-gauge-round-display-design.md`. Read it before any task.

**Working example:** `firmware/spikes/lcd128/` was proven on the owner's board on 2026-12-16 (pairing, scan fix, drawing, API request). Reuse its code where a task says so; it is deleted in Task 9.

## Global Constraints

- Work on branch `firmware/gauge-display`. Never commit to `main`. One PR for everything.
- Run commands from `firmware/`. Every task ends with `pio test -e native` passing. From Task 1 on, `pio run -e gauge` and `pio run -e esp32-s3-devkitm-1` must both build. The second needs the gitignored `src/config/wifi_credentials.h`; never print or commit it.
- **Never flash a board without the owner's OK.** Task 10 asks for it.
- The LED device's behavior must not change: do not edit existing files under `firmware/src/` outside `gauge/`. If an existing test fails, stop and ask the owner.
- `default_envs` stays `esp32-s3-devkitm-1` only, so a bare `pio run -t upload` can never put one device's firmware on both.
- Files in `gauge/core/` must not include `Arduino.h` or LovyanGFX. ArduinoJson is allowed there.
- Never log, print or commit the pairing PIN, Wi-Fi name or Wi-Fi password.
- No backend, schema, web or infra change.
- Pins: LCD SCLK 10, MOSI 11, CS 9, DC 8, RST 12, backlight 40; BOOT 0. Leave GPIO16 unused (future LED data).
- **Amended 2027-01-01 by [0054](../../decisions/0054-gauge-led-column-hardware.md):** the future LED data pin is GPIO5 (H2.20), not GPIO16.
- The `firmware` agent may only edit `firmware/`. Give Task 8's CI step and Task 9 to a general-purpose agent.
- Commit after each task with a descriptive message and the session's attribution lines.

## Review Focus

1. **Wi-Fi out for two days:** once the data no longer covers now, the tide screen drops out of the rotation instead of drawing a flat or old curve, and comes back by itself. (Tasks 2, 5)
2. **The day the clocks change:** high and low times on both sides of the change are right. (Task 2)
3. **Changing station:** the old station's curve is never shown under the new one, even if the first request for the new one fails. (Tasks 5, 7)
4. **Odd station names:** an empty state leaves no stray comma, and names with `'`, `&` or `<` show as typed. (Task 8)
5. **The station list fails to load on the phone:** the page says so and offers to retry; other settings can still be saved. (Task 8)

## File Map

```
firmware/platformio.ini                     [env:gauge]; gauge core added to [env:native]
firmware/src/gauge/
  main.cpp            setup/loop and wiring only
  Board.h             LCD driver setup (from the spike)
  core/ChartMath.h    chart geometry (from the spike)
  core/TideSeries.*   tide data: parse, query, station time, refresh rule
  core/Moon.*         phase, distance, and how lit a pixel is
  core/GaugeSettings.*  settings, validation, JSON
  core/View.*         which view to show; rotation; quick-restart counting
  SettingsStore.*     settings and restart count in flash
  WifiSetup.*         pairing, joining, forgetting
  TideClient.*        HTTPS requests
  SettingsServer.*    web page and endpoints
  screens/Screen.h, TideScreen.*, MoonScreen.*, SystemScreens.*
  web/page.html, web/search.mjs
firmware/test/native/test_gauge_{chart_math,tide_series,moon,settings,view}/
firmware/test/web/search.test.mjs
firmware/tools/gauge_screenshot.py          (from the spike)
```

---

### Task 1: The `gauge` build and chart maths

**Files:** Modify `firmware/platformio.ini`. Create `src/gauge/Board.h`, `src/gauge/core/ChartMath.h`, `src/gauge/main.cpp`, `test/native/test_gauge_chart_math/test_gauge_chart_math.cpp`, `tools/gauge_screenshot.py`.

**Interfaces — Produces:** `class Board : public lgfx::LGFX_Device`; everything in the spike's `ChartMath.h` **except** `TidePoint`, `TideTurn`, `heightAt`, `nextTurn`, `isRising`, `coversWindow`, which Task 2 replaces.

- [ ] **Step 1:** Copy the spike's `ChartMath.h` (geometry functions only) and its three geometry tests (`x_spans…`, `y_puts…`, `visible_column…`) to the new paths. Copy `Board.h` and `tools/screenshot.py` (as `gauge_screenshot.py`) unchanged.
- [ ] **Step 2:** In `platformio.ini`:
  - LED env: add `build_src_filter = +<*> -<gauge/>`.
  - New `[env:gauge]`: the spike's `[env:lcd128]` settings, including its comments and **both** linker/USB flags, plus `build_src_filter = -<*> +<gauge/>`, `test_ignore = native/*` and

    ```ini
    board_build.embed_txtfiles =
        src/gauge/web/page.html
        src/gauge/web/search.mjs
    ```

    Embedding was checked on this toolchain. The symbols are `_binary_src_gauge_web_page_html_start` and `_binary_src_gauge_web_search_mjs_start`, null-terminated. Create both files with placeholder content for now.
  - Native env: add `+<gauge/core/>` to `build_src_filter` and `lib_deps = bblanchon/ArduinoJson@^7.4.0`.
- [ ] **Step 3:** `main.cpp` for now: start serial at 115200, start the LCD and a 240×240 16-bit PSRAM sprite, show "FlowEbb". Include the spike's `__wrap__ZN13WiFiScanClass9_scanDoneEv` with its comment, since the linker flag needs it (it moves to `WifiSetup.cpp` in Task 6).
- [ ] **Step 4:** Run `pio test -e native`, `pio run -e gauge`, `pio run -e esp32-s3-devkitm-1`. Expected: all pass; the old 67 native tests still pass.
- [ ] **Step 5:** Commit.

### Task 2: Tide data

**Files:** Create `src/gauge/core/TideSeries.{h,cpp}`, `test/native/test_gauge_tide_series/test_gauge_tide_series.cpp`.

**Interfaces — Produces:**

```cpp
struct TidePoint { int64_t time; float height; int32_t offset; };  // UTC s, feet, station offset s
struct TideTurn  { int64_t time; float height; bool high; int32_t offset; };
struct TideSeries {
    std::string stationId;
    std::vector<TidePoint> points;   // ascending
    std::vector<TideTurn> turns;     // ascending
    int64_t fetchedAt = 0;           // 0 = never
};
enum class ParseResult { Ok, BadJson, ApiError, NoData };

// Fills `out` only on Ok; otherwise leaves it untouched.
ParseResult parseTides(const char* json, size_t len, const std::string& stationId, int64_t now,
                       TideSeries& out, ArduinoJson::Allocator* alloc = nullptr);
float  heightAt(const TideSeries&, int64_t t);        // NAN outside the data
int    nextTurn(const TideSeries&, int64_t now);      // index or -1
bool   isRising(const TideSeries&, int64_t now);
bool   coversNow(const TideSeries&, int64_t now);
int32_t offsetAt(const TideSeries&, int64_t t, int32_t fallback);  // nearest point's offset
bool   needsRefresh(const TideSeries&, const std::string& stationId, int64_t now);
bool   isStale(const TideSeries&, int64_t now);       // fetched over 24 h ago
std::string stationLocalIso(int64_t t, int32_t offset);  // "2026-12-16T16:54:00"
std::string clockText(int64_t t, int32_t offset);        // "4:54pm", "12:05am"
std::string tidesRequestBody(const std::string& stationId, int64_t now, int32_t offset);
```

- [ ] **Step 1: Write the failing tests.** Build the JSON in the test with the API's real shape: `{"data":{"tides":{"predictions":[{"timestamp":1797411599000,"localTime":"2026-12-16T03:59:59","height":2.93}],"extremes":[{"type":"HIGH","timestamp":1797415020000,"localTime":"2026-12-16T04:57:00","height":3.105}]}}}` (extend it to several points).

| Test | Asserts |
|---|---|
| `parses_points_turns_and_offsets` | times in seconds, `offset == -18000`, `high == true`, `stationId` and `fetchedAt` set |
| `clock_change_gives_each_turn_its_own_offset` | turns at 2026-11-01T05:30Z / local 01:30 (offset −14400) and 2026-11-01T07:30Z / local 02:30 (offset −18000); `clockText` gives `1:30am` and `2:30am` |
| `failed_parse_keeps_old_data` | for truncated JSON (`BadJson`), `{"errors":[{"message":"x"}]}` (`ApiError`) and one prediction (`NoData`), `out` is unchanged |
| `flat_zero_line_without_turns_is_no_data` | all heights 0 and `extremes: []` → `NoData`; all heights 0.0 with a turn → `Ok` |
| `entries_with_wrong_types_are_skipped` | a null height and an unknown `type` are dropped, the rest kept |
| `height_interpolates_and_is_nan_outside` | the spike's test, adapted |
| `direction_follows_the_next_turn` | the spike's test, adapted |
| `covers_now_only_inside_the_data` | true at first and last point, false 1 s outside, false when empty |
| `refresh_rule` | true when: never fetched; other station ID; `now - fetchedAt >= 12 h`; last point `< now + 13 h`. Otherwise false |
| `stale_after_24_hours` | false at 24 h, true at 24 h + 1 s |
| `clock_text` | midnight `12:00am`, noon `12:00pm`, `4:05pm` |
| `request_window` | the body parses as JSON, has `now − 13 h` and `now + 49 h` in station-local time, and the ID as a variable, not pasted into the query |

- [ ] **Step 2:** Run `pio test -e native -f "native/test_gauge_tide_series"`. Expected: fails to build.
- [ ] **Step 3:** Implement. Offset = `localTime` read as if it were UTC, minus `timestamp`, rounded to the nearest 900 s. Convert dates arithmetically (days-from-civil); `timegm` is missing on the device. The query asks for `predictions { timestamp localTime height } extremes { type timestamp localTime height }`.
- [ ] **Step 4:** Run the same command. Expected: pass.
- [ ] **Step 5:** Commit.

### Task 3: Moon

**Files:** Create `src/gauge/core/Moon.{h,cpp}`, `test/native/test_gauge_moon/test_gauge_moon.cpp`. Source to port: `web/src/utils/moon.ts` (tables 47.A and 47.B, `moonPosition`, `sunPosition`, `moonDistanceKm`, `moonIllumination`).

**Interfaces — Produces:**

```cpp
constexpr double NEAR_MOON_KM = 365000;
struct MoonNow { double fraction; double phase; double distanceKm; };  // phase: 0 new, 0.25 first, 0.5 full
MoonNow moonAt(int64_t unixSeconds);
// How lit a pixel is, 0..1. x right, y down, from the disc center; about 1 px of
// smoothing at the terminator. mirrored = southern hemisphere.
float moonLight(float x, float y, float radius, const MoonNow& m, bool mirrored);
// How much of a pixel is inside the disc, 0..1, with about 1 px of smoothing.
float discCoverage(float x, float y, float radius);
```

- [ ] **Step 1: Write the failing tests**, with the published values the website tests use:

| Test | Asserts |
|---|---|
| `distances_match_the_published_table` | within 300 km: 2026-11-13T17:50Z 405,619; 11-25T20:58Z 359,348; 12-11T06:46Z 406,421; 12-24T08:30Z 356,650; 2027-01-07T08:10Z 406,610; 01-21T21:49Z 357,285 |
| `phases_match_usno` | 2026-12-09T00:52Z fraction < 0.01; 12-17T05:42Z fraction 0.5 ± 0.02 and phase 0.25 ± 0.01; 12-24T01:28Z fraction > 0.99 and phase 0.5 ± 0.01; 12-30T18:59Z phase 0.75 ± 0.01 |
| `ranges_hold_for_a_month` | every 6 h of December 2026: phase in [0, 1), fraction in [0, 1] |
| `waxing_is_lit_on_the_right` | first quarter, r = 96: `moonLight(48,0)` is 1, `(-48,0)` is 0; mirrored swaps them |
| `waning_is_lit_on_the_left` | last quarter: the reverse |
| `crescent_and_gibbous_terminators` | waxing, fraction 0.25: `(72,0)` lit, `(24,0)` dark; fraction 0.75: `(-24,0)` lit, `(-72,0)` dark |
| `new_is_dark_and_full_is_lit` | center 0 and 1 |
| `disc_edge_is_smooth` | coverage 1 at the center, 0 at r + 1, strictly between 0 and 1 at r |

- [ ] **Step 2:** Run `pio test -e native -f "native/test_gauge_moon"`. Expected: fails to build.
- [ ] **Step 3:** Implement. Port the tables with a script or by copy, not by retyping. Use `double`. Pixel rule, for half-width `w = sqrt(r² − y²)` and `k = 1 − 2·fraction`: waxing (`phase < 0.5`) is lit where `x > k·w`, waning where `x < −k·w`; mirrored negates `x`.
- [ ] **Step 4:** Run the same command. Expected: pass.
- [ ] **Step 5:** Commit.

### Task 4: Settings

**Files:** Create `src/gauge/core/GaugeSettings.{h,cpp}`, `src/gauge/SettingsStore.{h,cpp}`, `test/native/test_gauge_settings/test_gauge_settings.cpp`.

**Interfaces — Produces:**

```cpp
struct ScreenInfo { const char* id; const char* name; };
struct Station { std::string id, name, state; float latitude = 0; int32_t timeZoneOffset = 0; };
struct GaugeSettings {
    Station station;                                  // empty id = not chosen
    std::vector<std::string> screens{"tide", "moon"};
    int intervalSeconds = 30;
    bool hasStation() const;
    bool southern() const;                            // latitude < 0
};
// Reads a whole settings object. Returns "" and fills `out`, or returns a
// plain-English reason and leaves `out` untouched.
std::string parseSettings(const char* json, size_t len, const ScreenInfo* known, int knownCount, GaugeSettings& out);
std::string settingsJson(const GaugeSettings&);       // what parseSettings reads

namespace SettingsStore {                             // NVS namespace "gauge"
    GaugeSettings load(const ScreenInfo* known, int knownCount);  // defaults if absent or invalid
    bool save(const GaugeSettings&);                  // one string key, so all or nothing
    int shortRuns();  void setShortRuns(int);
}
```

Settings JSON: `{"station":{"id","name","state","latitude","timeZoneOffset"},"screens":["tide","moon"],"intervalSeconds":30}`

- [ ] **Step 1: Write the failing tests.** `round_trip` (name `O'Neil & <Bay>`, empty state); `defaults` (no station, both screens, 30); and a rejection test, checking that a reason is given and `out` is unchanged, for each of: not JSON; missing station; ID empty, over 12 characters, or not letters and digits; name empty or over 80 characters; state over 20 characters; latitude outside ±90 or not a number; offset outside ±50400; no screens; unknown screen; repeated screen; interval other than 10, 30, 60 or 300.
- [ ] **Step 2:** Run `pio test -e native -f "native/test_gauge_settings"`. Expected: fails to build.
- [ ] **Step 3:** Implement both files.
- [ ] **Step 4:** Run the test, then `pio run -e gauge`. Expected: both pass.
- [ ] **Step 5:** Commit.

### Task 5: What to show

**Files:** Create `src/gauge/core/View.{h,cpp}`, `test/native/test_gauge_view/test_gauge_view.cpp`.

**Interfaces — Produces:**

```cpp
enum class View { Pairing, Joining, CantJoin, ChooseStation, GettingTime, SettingsReminder, Screens, LoadingTides, NoTides };
struct ViewInputs {
    bool pairing, online, everOnline, clockSet, hasStation, stationSavedThisBoot;
    bool anyScreenReady, tideTried;   // tideTried: a fetch for this station has finished
    uint32_t offlineMs;               // since boot or since the link dropped
    uint32_t sinceFirstOnlineMs;      // 0 while never online
};
View chooseView(const ViewInputs&);

struct Rotation { int current = -1; uint32_t shownAt = 0; };
// Index to show, or -1 if none is ready. Moves on after intervalMs, skips ones
// that aren't ready, and leaves at once if the current one stops being ready.
int rotate(Rotation&, const bool* ready, int count, uint32_t nowMs, uint32_t intervalMs);

constexpr int QUICK_RESTARTS_TO_FORGET = 3;
constexpr uint32_t QUICK_RESTART_MS = 10000;
struct BootDecision { bool forgetWifi; int shortRuns; };          // shortRuns: value to save now
BootDecision onPowerUp(int savedShortRuns, bool wasPowerOn);
```

- [ ] **Step 1: Write the failing tests.** `chooseView`, first match wins:

| Order | When | View |
|---|---|---|
| 1 | pairing | Pairing |
| 2 | no station, online | ChooseStation |
| 3 | not online, and (never online or no station): `offlineMs` < 30 s / ≥ 30 s | Joining / CantJoin |
| 4 | clock not set | GettingTime |
| 5 | `sinceFirstOnlineMs` < 20 s and station not saved this boot | SettingsReminder |
| 6 | a screen is ready | Screens |
| 7 | `tideTried` false / true | LoadingTides / NoTides |

  One test per row, plus `link_drop_after_setup_keeps_screens` (everOnline, not online, station, clock set → Screens).

  `rotate`: first call picks the first ready one; stays until the interval, then the next; wraps; a single ready one never changes; skips unready; the current one becoming unready moves on at once; none ready → −1, and recovers when one is; correct across `millis()` wrap (`shownAt = 0xFFFFFFF0`).

  `onPowerUp`: saved 0 → {false, 1}; 2 → {false, 3}; 3 → {true, 0}; not a power-on → {false, 0}. So three runs cut short clear Wi-Fi on the fourth power-up.
- [ ] **Step 2:** Run `pio test -e native -f "native/test_gauge_view"`. Expected: fails to build.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: pass.
- [ ] **Step 5:** Commit.

### Task 6: Wi-Fi setup and the screens

**Files:** Create `src/gauge/WifiSetup.{h,cpp}`, `src/gauge/screens/{Screen.h,TideScreen.*,MoonScreen.*,SystemScreens.*}`. Modify `main.cpp`.

**Interfaces — Consumes:** Tasks 1–5. **Produces:**

```cpp
namespace WifiSetup {
    enum class PairState { Waiting, Joining, Refused };
    void begin();                       // joins the saved network, or starts pairing
    void loop();                        // retries a lost link
    bool pairing();  PairState pairState();  bool online();  bool everOnline();
    uint32_t offlineMs();  uint32_t sinceFirstOnlineMs();
    const char* pairingName();          // "PROV_XXXXXX"
    const char* pin();
    const char* hostName();             // "flowebb-xxxxxx"
    void forgetAndRestart();
}
struct ScreenContext { int64_t now; const TideSeries& tides; const GaugeSettings& settings; };
class Screen {
public:
    virtual ScreenInfo info() const = 0;
    virtual bool ready(const ScreenContext&) const = 0;
    virtual void draw(LGFX_Sprite&, const ScreenContext&) const = 0;
};
Screen* const* allScreens(int& count);  // the only list to edit when adding a screen
namespace SystemScreens {
    void pairing(LGFX_Sprite&, const char* name, const char* pin, WifiSetup::PairState);
    void settingsLink(LGFX_Sprite&, const char* title, const char* ip, const char* hostName);
    void message(LGFX_Sprite&, const char* title, const char* line1, const char* line2);
}
```

- [ ] **Step 1: `WifiSetup`**, from the spike: event handler, new random PIN each boot, `WIFI_PROV_SECURITY_1`, `FREE_BTDM`, the reset after refused details, and the scan wrap moved here with its comment. New: call `WiFi.reconnect()` every 30 s while offline and not pairing; start mDNS on joining (`hostName()`, service `http`/`tcp`/80); `forgetAndRestart()` uses `esp_wifi_restore()` and leaves the `gauge` settings alone. Values written by the event task and read by `loop()` must be `volatile` or atomic.
- [ ] **Step 2: Tide screen** (`id "tide"`, name `Tide chart`): the spike's `drawChart` with its colors and layout, using Task 2's functions. Times use `clockText` with the turn's own offset; the top time uses `offsetAt(now)` and is amber when `isStale`. `ready` = `coversNow`.
- [ ] **Step 3: Moon screen** (`id "moon"`, name `Moon`): radius 96, centered; background `#15171b`, dark disc `#2a2c31`, lit `#efe9da`, mixed with `discCoverage` and `moonLight`. Glow from the disc's edge to the glass edge (24 px): `#ffaa46` from 0.75 to 0 when `distanceKm < NEAR_MOON_KM`, else `#efe9da` from 0.18 to 0. Mirrored when `settings.southern()`. `ready` = clock set.
- [ ] **Step 4: System screens:** `pairing` is the spike's `drawSetup`. `settingsLink` shows the title, a QR code for `http://<ip>/`, then the IP and `<hostName>.local`. Use the title `Choose your station` for `ChooseStation` and `Settings` for `SettingsReminder`.
- [ ] **Step 5: `main.cpp`:** at boot, read `esp_reset_reason()` and apply `onPowerUp`; set short runs to 0 once uptime passes 10 s. Each pass, build `ViewInputs`, call `chooseView`, draw, push. Redraw on any view or screen change and otherwise once a second; redraw the moon once a minute. `CantJoin` text: `Can't join Wi-Fi` / `To set up again, unplug it` / `within 10 s, 3 times`. BOOT held 3 s calls `forgetAndRestart()`. Time comes from `configTime(0, 0, "pool.ntp.org")` (UTC).

  Serial keys: `s` sends a screenshot, drawing the pairing screen with PIN `00000000`; `w` runs the spike's scan check while pairing; `1` and `2` show the tide and moon with made-up data for layout checks; `0` goes back to normal.
- [ ] **Step 6:** Run `pio test -e native`, `pio run -e gauge`, `pio run -e esp32-s3-devkitm-1`. Expected: all pass. Drawing can only be checked on the board (Task 10); say so in the report.
- [ ] **Step 7:** Commit.

### Task 7: Tide requests and the settings server

**Files:** Create `src/gauge/TideClient.{h,cpp}`, `src/gauge/SettingsServer.{h,cpp}`. Modify `main.cpp`.

**Interfaces — Consumes:** `tidesRequestBody`, `parseTides`, `parseSettings`, `settingsJson`, `SettingsStore`, `WifiSetup`, `allScreens`, and `FetchBackoffState` with its functions from `src/services/FetchBackoff.h`. **Produces:**

```cpp
namespace TideClient {
    ParseResult fetch(const Station&, int64_t now, int32_t offset, TideSeries& out);  // ApiError if HTTP fails
    bool streamStations(std::function<bool(const uint8_t*, size_t)> write, std::function<void()> onStart);
}
enum class TideStatus { Loading, Ok, None };
namespace SettingsServer {
    struct Hooks {
        std::function<GaugeSettings()> current;
        std::function<bool(const GaugeSettings&)> apply;  // saves; false if saving failed
        std::function<TideStatus()> tideStatus;
    };
    void begin(Hooks);  void loop();
}
```

| Request | Response |
|---|---|
| `GET /` | embedded `page.html`, `text/html; charset=utf-8` |
| `GET /search.mjs` | embedded `search.mjs`, `text/javascript` |
| `GET /api/settings` | `settingsJson` plus `"availableScreens":[{"id","name"}]` and `"tideStatus":"loading"`, `"ok"` or `"none"` |
| `POST /api/settings` | 200 with the same body as GET; 400 `{"error":reason}`; 500 `{"error":"Could not save"}` |
| `GET /api/stations` | the API's JSON for `{ stations(lat: 0, lon: 0, limit: 5000) { id name state latitude timeZoneOffset } }`, passed through; 502 `{"error":…}` if it fails before the first byte |
| `POST /api/wifi/forget` | 200, then `forgetAndRestart()` about 1 s later |

- [ ] **Step 1: `TideClient`:** HTTPS POST as in the spike (`setInsecure`, 10 s timeout). Give `parseTides` an `ArduinoJson::Allocator` backed by `heap_caps_*(MALLOC_CAP_SPIRAM)`: the answer is about 57 KB. `streamStations` (368 KB) must never hold the whole list; use `HTTPClient::writeToStream` with a small `Stream` that forwards blocks.
- [ ] **Step 2: `SettingsServer`:** core `WebServer` on port 80. Both POSTs answer 403 without the header `X-FlowEbb: 1` (register it with `collectHeaders`), and 413 for a body over 2 KB. Add `X-Frame-Options: DENY` to the page. Send no CORS headers.
- [ ] **Step 3: `main.cpp`:** start the server once online and not pairing. Fetch when online, clock set, a station is chosen, `needsRefresh`, and `shouldAttemptFetch`. Record success or failure; never restart on failures. When `apply` changes the station ID: clear the `TideSeries`, reset the backoff and `tideTried`, set `stationSavedThisBoot`. The request offset is `offsetAt(now)`, falling back to `station.timeZoneOffset`.
- [ ] **Step 4:** Add to `test_gauge_tide_series`: `cleared_series_needs_refresh_and_is_not_ready` (a default `TideSeries` gives `needsRefresh` true and `coversNow` false), which pins Review Focus 3.
- [ ] **Step 5:** Run all three commands from Task 6 Step 6. Expected: pass.
- [ ] **Step 6:** Commit.

### Task 8: The settings page

**Files:** Create `src/gauge/web/search.mjs`, `src/gauge/web/page.html`, `test/web/search.test.mjs`. Modify `.github/workflows/verify.yml` (`firmware-test` job).

**Interfaces — Produces:** `export function matchStations(stations, query, limit = 30)` → `{ matches, total }`; `export function stationLabel(station)`.

- [ ] **Step 1: Write the failing tests** (`node:test`, `node:assert/strict`):

| Test | Asserts |
|---|---|
| every word must match | `"hyannis ma"` finds `HYANNISPORT`/`MA`, not `HYANNIS`/`FL` |
| ignores case and extra spaces | `"  HyAnNiS "` matches |
| matches the ID | `"8447605"` finds it |
| limits and counts | 50 matches → 30 in `matches`, `total` 50 |
| empty query | no matches, `total` 0 |
| label | `HYANNISPORT, MA · 8447605`; with an empty or null state `Roseau, Dominica · TEC4771` |
| odd characters | a name `O'Neil & <Bay>` is returned unchanged by the label |

- [ ] **Step 2:** Run `node --test test/web/search.test.mjs`. Expected: fails, module not found.
- [ ] **Step 3:** Implement `search.mjs`. Run again. Expected: pass.
- [ ] **Step 4: `page.html`:** the layout in the spec's "Settings page", in one file with inline CSS and `<script type="module">` importing `/search.mjs`. Must have: a mobile viewport; real `<label>`s; 16 px or larger inputs (smaller ones make iPhones zoom); light and dark; station text set only with `textContent`; `X-FlowEbb: 1` on POSTs. Behavior:
  - Load settings first, then stations. While loading: "Loading stations…". If that fails, or the answer has no `data.stations`: "Couldn't load the station list." with a **Try again** button; everything else still works.
  - Interval is hidden unless two or more screens are ticked. Save is disabled with no station or no screen, with the reason shown.
  - After saving: "Saved." Then check `GET /api/settings` every 2 s, for up to 30 s, while `tideStatus` is `loading`. On `none`, show "No tide data for this station right now. The device will keep trying."
  - "Set up Wi-Fi again" uses `confirm()`, then says to follow the device's screen.
- [ ] **Step 5:** Check the page in a browser against a throwaway local mock server (in the scratchpad, not committed) at 390 px wide: pick a station, save, the station-list failure, and one screen only.
- [ ] **Step 6:** Add a step to the `firmware-test` job: `node --test test/web/search.test.mjs` (the job already runs in `firmware/`).
- [ ] **Step 7:** Run `pio run -e gauge` and the native tests. Commit.

### Task 9: Docs and removing the spike

**Files:** Delete `firmware/spikes/lcd128/`. Create `docs/decisions/0049-gauge-round-display-firmware.md`. Modify `docs/decisions/README.md` (index), `docs/decisions/0026-device-graphql-contract.md`, `firmware/CLAUDE.md`, `firmware/README.md`, `docs/architecture.md`, root `CLAUDE.md` (firmware rows).

- [ ] **Step 1:** ADR 0049, using the template in `docs/decisions/README.md`: second env in one project; settings served by the device over plain HTTP with no password; stock Espressif app; Wi-Fi always on; three quick restarts; moon computed on the device; and the core 2.0.17 scan bug, with its evidence from the spike's README.
- [ ] **Step 2:** ADR 0026: add the fields the gauge reads (`predictions { timestamp localTime height }`, `extremes.localTime`, `stations { id name state latitude timeZoneOffset }`) and that it relies on `limit: 5000` returning every station. Mirror this in `firmware/CLAUDE.md`'s rules, along with the `gauge` commands, directory map, and "Wi-Fi off between updates applies to the LED device".
- [ ] **Step 3:** `firmware/README.md`: a gauge section covering flashing (`pio run -e gauge -t upload --upload-port <wch port>`), pairing, settings, resetting Wi-Fi, and the screenshot tool.
- [ ] **Step 4:** `git rm -r firmware/spikes`. Run `bash scripts/check-repo-rules.sh`, the native tests and both builds. Commit.

### Task 10: On the board (needs the owner)

- [ ] **Step 1: Ask the owner for the OK to flash** the gauge board. On 2026-12-16 it was at `<WCH port>`; check with `pio device list`. Opening the serial port restarts the board, and several quick opens can count as quick restarts.
- [ ] **Step 2:** Flash, then capture both screens with keys `1` and `2`, and the pairing screen. Look at the pictures and fix what is wrong.
- [ ] **Step 3:** Compare the live tide screen with the API for the chosen station, and the moon with the website.
- [ ] **Step 4: With the owner,** tick each:
  - [ ] Pairing from cleared Wi-Fi, including one wrong password and then the right one
  - [ ] The settings QR code opens the page on an iPhone; choosing a station works
  - [ ] Both screens look right by eye, including the edges
  - [ ] Rotation, one screen only, and changing station
  - [ ] Restarting keeps all settings; the settings QR code shows for 20 s
  - [ ] Wi-Fi reset three ways: the page, three quick restarts, BOOT. Station and screens are kept
  - [ ] Router off: screens keep running, and the link comes back
- [ ] **Step 5:** Overnight run. Log uptime and free heap every 10 minutes over serial (numbers only). Expected: no restart, and no steady fall in free heap.
- [ ] **Step 6:** Add the results to ADR 0049. Run every lint and test, do the whole-branch review, then ask the owner before pushing and opening the PR. Merging is the owner's call; firmware has no deploy.
