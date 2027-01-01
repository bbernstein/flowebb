# firmware/: ESP32-S3 tide devices

Read the root `CLAUDE.md` first. Run every command below from `firmware/`.

Two builds share this project: the tide LED device (`esp32-s3-devkitm-1`, the
default) and the tide gauge (`gauge`), a round-LCD device in `src/gauge/`
([0049](../docs/decisions/0049-gauge-round-display-firmware.md)). Unless a
section says "gauge", it is about the LED device.

## Stack

- ESP32-S3 (`esp32-s3-devkitm-1`), Arduino framework via PlatformIO.
- Libraries: Adafruit NeoPixel, Arduino_JSON (`platformio.ini`).
- One WS2812 LED on GPIO48. The device fetches tides over Wi-Fi, caches them in
  Preferences, and updates the LED. The main loop stays awake: it does not
  deep-sleep today, and `DEEP_SLEEP_DURATION` in `config.h` is unused. See
  [0027](../docs/decisions/0027-deep-sleep-programming-guard.md) before
  re-enabling deep sleep.

## Directory map

| Path | Contents |
|---|---|
| `src/main.cpp` | setup/loop (always-awake loop; wake-cause cache logic) |
| `src/services/TideService.*` | GraphQL request to the API and response parsing |
| `src/services/WiFiService.*`, `src/services/TimeService.*` | Wi-Fi connection, NTP time |
| `src/display/` | LED controller (colors, wave animation) |
| `src/models/`, `src/storage/`, `src/utils/` | tide data model, Preferences storage, helpers |
| `src/config/config.h` | station ID, location, timing, LED settings (committed) |
| `src/config/wifi_credentials.h.template` | template for Wi-Fi credentials and `TIDE_API_ENDPOINT` |
| `src/gauge/` | the tide gauge: its own `main.cpp`, Wi-Fi setup (`WifiSetup.*`), settings server and storage (`SettingsStore.*`), API client (`TideClient.*`), background downloads and checks for website settings (`TideFetcher.*`), weeks of tides in flash (`TideStore.*`), optional clock module (`RtcClock.*`) |
| `src/gauge/core/` | gauge logic with no Arduino or LovyanGFX includes, tested on the Mac: `chooseView`, request reader, private link and its key, settings and tide parsing, settings sent from the website (`DeviceSettings`) and when to check for them (`CheckPace`), moon and moon picture, chart maths, week storage format, rules for stored files, download planning and pacing, retry timing, clock module registers, the old Wi-Fi copy check |
| `src/gauge/screens/` | what each screen draws (tide, moon, system messages) |
| `src/gauge/web/` | the settings page and its search code, embedded in the firmware |
| `tools/gauge_screenshot.py` | saves what the gauge LCD shows as a PNG |
| `test/native/` | host-side Unity tests for hardware-independent logic (`pio test -e native`) |

## Commands

```bash
# One-time: create the local credentials file (gitignored), then edit it
cp src/config/wifi_credentials.h.template src/config/wifi_credentials.h

pio run                  # build
pio run -t upload        # flash a connected device
pio device monitor       # serial monitor (115200 baud)
pio test -e native       # host-side unit tests in test/native/ (no device needed)

# Tide gauge. Always pass -e gauge: a bare `pio run -t upload` builds the LED device.
pio run -e gauge
pio run -e gauge -t upload --upload-port <WCH port>   # check the port first
node --test test/web/search.test.mjs                  # settings page search
```

`pio run` builds only the ESP32 env (`default_envs`). The `native` env compiles
just the pure sources listed in its `build_src_filter` (today
`src/display/TideInterval.cpp`, `src/models/TideExtreme.cpp` and everything in
`src/gauge/core/`; header-only
`src/services/ClockSync.h` and `src/services/FetchBackoff.h` need no entry).
Code in that list must not include `Arduino.h`; put the testable logic there
and keep the Arduino glue thin. See
[0037](../docs/decisions/0037-firmware-host-unit-tests.md).

The API endpoint is `TIDE_API_ENDPOINT` (`https://api.flowebb.com/graphql`) in
`src/config/`. CI runs `pio test -e native` (the `firmware-test` job) but does
not build the ESP32 image, so run `pio run` yourself before reporting.

## Rules

- The device depends on the API fields it reads. Do not break them. It sends
  `tides(stationId, startDateTime, endDateTime)` and reads `localTime`,
  `waterLevel`, `tideType`, `timeZoneOffsetSeconds`, and
  `extremes { type timestamp height }`. Devices in the field update rarely
  and by hand, so the backend must keep serving these fields unchanged.
- New logic needs unit tests. Put hardware-independent logic where `pio test`
  can cover it. If something can only be verified on hardware, say so in your
  report.
- Gauge: it reads the same `tides` fields, and also `predictions { timestamp localTime height }`,
  `extremes { localTime }` and `stations { id name state latitude timeZoneOffset }`
  from `stations(lat: 0, lon: 0, limit: 5000)`. It relies on `limit: 5000`
  returning every station. It asks for one week at a time (plus 2 hours each
  side), up to 57 weeks ahead. It also reads `deviceSettings(key) { version
  station { id name state latitude timeZoneOffset } screens intervalSeconds }`,
  where null means nothing was sent
  ([0053](../docs/decisions/0053-device-settings-by-private-link.md)). Do not break these either
  ([0026](../docs/decisions/0026-device-graphql-contract.md)).
- Gauge: `src/gauge/core/` must not include `Arduino.h` or LovyanGFX. Gauge
  code must compile as C++11 (the device build), though native tests are C++17.
  Never log or print the pairing PIN, Wi-Fi name or Wi-Fi password, or the
  private link, its secret or its key (`core/DeviceKey.h`), nor the request or
  answer of a check for website settings. Never serve them in
  an HTTP answer either. Nothing in `src/gauge/` may change the LED device, and the LED device must not read `gauge/`.
- Gauge: the settings server's request reader relies on protected members of
  Arduino core 2.0.17 and the Wi-Fi scan fix relies on that core's internals.
  Do not change the `espressif32@6.9.0` pin without checking both.
- Keep memory and power in mind: Wi-Fi off between updates (this applies to the
  LED device; the gauge keeps Wi-Fi on for its settings page), and no blocking
  waits beyond `WIFI_TIMEOUT`. Any return to deep sleep must keep the GPIO0
  programming-mode guard ([0027](../docs/decisions/0027-deep-sleep-programming-guard.md)).
- Arduino_JSON pitfalls (#26, ADR 0039): never assign a temporary `JSONVar`
  into a parent (`doc["k"] = makeObj()`). Bind it to a named variable first.
  Never call `operator[]` through a `const JSONVar&`, because it silently
  compiles as the built-in subscript. Pass `JSONVar` by value.
- Never flash a device unless the owner asks you to.

## Never commit secrets or private data

The root rule applies in full. Here: never commit
`src/config/wifi_credentials.h`. Only the `.template` with placeholder values
is tracked. Never put real SSIDs, passwords, or tokens in `config.h` or the
template.

## Decisions

Check [`docs/decisions/`](../docs/decisions/README.md) before changing behavior here.

Key decisions:

- [0026: The device is a thin GraphQL client and depends on fixed tide fields](../docs/decisions/0026-device-graphql-contract.md)
- [0031: The LED color tracks tide level, red at low water and green at high, with a faint blue wave](../docs/decisions/0031-led-color-semantics.md)
- [0027: Deep sleep must keep a programming-mode escape (GPIO0)](../docs/decisions/0027-deep-sleep-programming-guard.md)
- [0022: Firmware is split into config, models, services, storage, display and utils](../docs/decisions/0022-firmware-module-layout.md)
- [0049: The tide gauge is a second build in firmware/, set up over Bluetooth and a settings page on the device](../docs/decisions/0049-gauge-round-display-firmware.md)
- [0052: The tide gauge stores 13 months of tides and runs without Wi-Fi](../docs/decisions/0052-gauge-offline-season.md)
- [0053: Device settings are stored by the API under a hash of a private link](../docs/decisions/0053-device-settings-by-private-link.md)
- [0054: The tide gauge's LED column, light sensor and power are wired to header H2](../docs/decisions/0054-gauge-led-column-hardware.md)
- [0037: Firmware logic is unit-tested on the host through a native PlatformIO env](../docs/decisions/0037-firmware-host-unit-tests.md)
- [0032: Battery power: 2xAA through a boost converter, sized by duty cycle](../docs/decisions/0032-battery-power-budget.md)
- [0039: Firmware backs off failed fetches and rejects bad cached data](../docs/decisions/0039-firmware-fetch-backoff-and-cache-validation.md)
