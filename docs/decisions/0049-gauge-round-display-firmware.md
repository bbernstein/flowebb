# 0049: The tide gauge is a second build in firmware/, set up over Bluetooth and a settings page on the device

**Status:** Accepted (amended by 0052 and 0053)

**Date:** 2026-12-16

**Note (2026-12-30):** [0052](0052-gauge-offline-season.md) replaces three parts
of this record. Tide data is now stored for 13 months ("Tide data"). Three quick
restarts keep the old Wi-Fi for when nobody pairs ("Three quick restarts clear
the Wi-Fi"). Tides download in their own task, so only the station list still
makes the loop wait ("The loop waits"). The gauge also no longer uses
`FetchBackoff`.

**Note (2026-12-31):** [0053](0053-device-settings-by-private-link.md) adds setting
up the gauge from the website, which this record had rejected for now. The QR code
now opens the website with the gauge's private link; the address of the gauge's own
page stays below it as text, and is in the code only if the link can't be saved. The
gauge now asks the API for settings about once an hour, or every 5 s at first while
it has no station, and uses `FetchBackoff` again for those checks. The settings page
can also replace the private link. Everything else about the page still holds.

## Context

The tide gauge is a walnut device with an LED column and a round window. The
owner has the Waveshare ESP32-S3-LCD-1.28 (non-touch, round 240x240 LCD) and
wants its part built now: show the tide chart and the moon, and let the owner
pick the station without a computer. The walnut frame covers the board's
buttons, so every state must be recoverable from a phone or by unplugging it.

## Decision

- **A second PlatformIO env in `firmware/`.** `env:gauge` builds `src/gauge/`
  with its own `main()`. The LED device's env builds everything except
  `gauge/`. `default_envs` stays the LED device, so a bare `pio run` or
  `pio run -t upload` never builds the gauge. The two share tested code such as
  `FetchBackoff`. Logic that needs no hardware is in `src/gauge/core/` and runs
  in `pio test -e native` (see [0037](0037-firmware-host-unit-tests.md)).
- **Settings page served by the device.** Plain HTTP on port 80, no password,
  built into the firmware. The owner picks the station, the screens and how
  often they change. Saving writes flash and takes effect without a restart.
  Anyone on the same Wi-Fi can open it, and the risk accepted is someone at home
  changing the station. Changing requests must carry `X-FlowEbb: 1`, which stops
  an ordinary page from another website, open on the phone, from changing the
  device. It does not stop DNS rebinding: a page whose own name is made to point
  at the device counts as the same site and can send the header. Such a page
  could change the settings or clear the Wi-Fi. The phone can't call the API
  itself (the API only answers browser requests from the FlowEbb site), so the
  device passes the station list through, for at most 60 seconds.
- **Own request reader.** The Arduino `WebServer` keeps every header and the
  whole body before any handler runs, so one huge request could use all memory.
  `LimitedServer` in `SettingsServer.cpp` replaces its reading with
  `HttpRequestReader`: 4 KB for the request line and headers, 2 KB for the
  body, and a 413 or 400 otherwise. It uses protected members of the library,
  so it is only known to work with Arduino core 2.0.17, which
  `platformio.ini` pins through `espressif32@6.9.0`.
- **Wi-Fi setup with Espressif's stock "ESP BLE Provisioning" app.** Safari on
  iPhone has no Web Bluetooth, and our own app is a lot to build. The app sends
  the password encrypted, using an 8-digit PIN that is random at each boot and
  never logged. The device is named `PROV_XXXXXX`, because the app lists
  devices by that prefix.
- **Wi-Fi always on.** The page must be reachable, and the gauge is USB
  powered. This differs from the "Wi-Fi off between updates" rule in
  `firmware/CLAUDE.md`, which still holds for the LED device. A battery gauge
  will need to revisit it.
- **Three quick restarts clear the Wi-Fi.** Starting the device three times in a
  row, each unplugged within 10 seconds, clears the saved Wi-Fi and opens
  pairing. It counts only power-on resets, and the count is cleared 10 seconds
  after any start. The device answers the page and fetches tides only after
  those 10 seconds, because either can block the loop and delay clearing the
  count. The station and screens are kept. This covers a changed router or
  password, when the page can't be reached. The page has a "Set up Wi-Fi again"
  button, and on the bench holding BOOT for 3 seconds does the same.
- **Settings QR code first.** For 20 seconds after the first join of each
  power-up, unless a station was saved since power-up, the screen shows a QR
  code for the settings page, so the page can always be reached again by
  unplugging the device. It comes before "Getting the time", so a slow time
  server can't hide it. There is no default station: until one is saved the
  screen says "Choose your station", because a wrong default looks like a
  working device.
- **Moon computed on the device.** `core/Moon.cpp` ports the position,
  distance and illumination parts of `web/src/utils/moon.ts`
  ([0045](0045-tide-chart-moon-row.md)), so the device and website agree, and
  the moon works when the internet doesn't. A moon feed from the API would be a
  schema change.
- **Tide data.** Asks for 13 hours back to 49 hours ahead. Asks again after 12
  hours, when the station changes, when under 13 hours remain ahead, or when
  now is in a hole (below), but never more than every 15 minutes after a short
  or patchy answer. Failures use
  `FetchBackoff` and never restart the device. An answer with no highs or lows
  and every height 0 counts as missing data. So does a hole: the API can return
  a day with no predictions between days that have them, and where the points
  are more than 30 minutes apart (normally 6) no height is shown and the curve
  breaks, instead of a straight line drawn across. If the clock is set back to
  before the last fetch, it asks again. Station time comes from the data
  (`localTime` minus `timestamp`), so clock changes need no zone rules on the
  device. Times are the station's local time
  ([0015](0015-backend-times-in-station-local-zone.md)).
- **The loop waits while the device talks to the API.** Fetching tides blocks
  `loop()`, normally for seconds and up to about 40 in the worst case (10 s
  limits on connecting, handshaking and waiting for data). The screen and page
  don't update meanwhile. Fetching only starts from `loop()`, never while
  answering the phone, and a client that reports itself closed after 10 s
  without data keeps a dropped Wi-Fi link from hanging it. Secure requests run
  on the loop's stack, so it is 16 KB instead of the default 8.
- **HTTPS certificates are not checked**, as on the LED device: the data is
  public. Both devices should be improved together later.
- **Arduino core 2.0.17 scan bug, carried over from the spike.** The app found
  no networks. The core's Wi-Fi event task reads each finished scan, which
  empties the list before the setup code reads it. In the spike, on the first
  scan after boot, the radio found 5 networks and setup saw 0, 4 boots out of
  4. Wrapping the call out with the linker flag
  `-Wl,--wrap=_ZN13WiFiScanClass9_scanDoneEv` (`platformio.ini`; the
  replacement is in `WifiSetup.cpp`) fixed it: the first scan then worked on 6
  boots out of 6. Any firmware that uses Bluetooth setup on this core needs the
  same fix. The flag stops working if the core changes, so the core stays pinned.

## Alternatives rejected

- **Pick the station on flowebb.com and send it to the device.** Has the map and
  "near me", but needs website work as well as a device page. Could be added on
  top of the page. There is no "near me" on the page, because browsers only
  allow location on HTTPS pages.
- **Our own phone app.** The smoothest, but a whole app to build and maintain.
- **A separate project for the gauge.** It would copy shared code and tests.
- **A moon field in the API.** A schema change, and a moon that stops with the
  internet.
- **A password on the settings page.** Not worth the setup for the risk above.

## Platforms

firmware. No backend, schema, web or infra change. The device reads more API
fields, listed in [0026](0026-device-graphql-contract.md).

## Consequences

- **Partly tested on the board, on 2026-12-16.**
  - Works: joining with saved Wi-Fi; saving a station from a browser, kept
    across a restart; the tide screen's height, direction and next low, which
    matched the API; the moon, which matched the same code run on a Mac.
  - The settings server sent the page intact, refused a changing request
    without the header (403), a bad body (400) and bodies of 3 KB and 5 MB
    (413), and kept its settings. The full station list (3,462 stations,
    368 KB) arrived 10 times out of 10, usually in 5-6 s and once in 16 s.
  - Memory: at least 11.9 KB of the 16 KB stack stayed free, and 239-256 KB of
    heap.
  - Not tested with this firmware: pairing from cleared Wi-Fi (including a
    wrong password), the three ways to reset Wi-Fi, losing the router or the
    internet, and an overnight run. Bluetooth pairing was proven only in the
    spike (`firmware/spikes/lcd128/`, removed in the same change).
- Opening the serial port restarts the board, which reports a power-on. So it
  very likely counts as a quick restart.
- Open question: whether a quick unplug reports a power-on or a brownout reset.
  Only power-on counts towards the three quick restarts.
- Anyone on the same Wi-Fi can change the station and clear the Wi-Fi.
- The gauge relies on `stations(limit: 5000)` returning every station
  (3,462 on 2026-12-16).

## Source

Design in `docs/superpowers/specs/2026-12-16-gauge-round-display-design.md` and
the plan beside it. The spike's results were in `firmware/spikes/lcd128/README.md`
until it was removed.
