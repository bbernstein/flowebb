# Tide gauge: round display, Wi-Fi setup and settings page

Status: approved by the owner 2026-12-16. Firmware only: no backend,
schema, web or infra change.

**Amended 2027-01-01 by [0054](../../decisions/0054-gauge-led-column-hardware.md):**
the future LED data pin was changed in place from GPIO16 to GPIO5 (H2.20).

Design sources (owner's claude.ai pages):
[build guide](https://claude.ai/artifact/Mr47YVBoS1BD778xEww6SA),
[device mockups](https://claude.ai/artifact/EUhUo3a1GmjqAJDVb59Y4i) ("Tide gauge column").
Working test on real hardware: `firmware/spikes/lcd128/` (2026-12-16).

**(My call)** marks a choice Claude made. Everything else was said or chosen by
the owner, or is a fact that was checked.

## Intent

The FlowEbb tide gauge is a walnut wall or table device: an LED column shows the
tide and a round window above it shows the moon. The owner has the round-screen
board and wants its part of the product built now. The Bluetooth and Wi-Fi setup
is the same one the whole gauge needs, so it is built once here. The screen
should be able to show different things, starting with the tide chart and the
moon, and the owner should be able to choose which tide station it follows.

## Goals

1. A second firmware build in `firmware/` for the Waveshare ESP32-S3-LCD-1.28
   (non-touch). The existing single-LED device keeps building and behaving as now.
2. Wi-Fi setup over Bluetooth with Espressif's stock "ESP BLE Provisioning" app,
   as proven in the spike.
3. A settings page served by the device, to choose the tide station, the screens
   to show, and how often to change between them.
4. Two screens: **Tide** and **Moon**.
5. Adding a third screen later means adding one screen class and listing it. The
   settings page picks it up without changes.

## Non-goals

- LED strip, light sensor, dimming, battery. The future LED data pin, GPIO5
  on H2.20 ([0054](../../decisions/0054-gauge-led-column-hardware.md)), is left unused.
- Switching screens by tapping the frame. It may be added once the frame exists.
- A phone app, and picking a station on flowebb.com. Either could come later and
  reuse the device's settings endpoints.
- Over-the-air updates, metric units, 24-hour time, moon names or dates on screen.

## Anti-goals

- Getting stuck in the frame. The walnut frame covers the board's buttons, so
  every state must be recoverable by using the phone or unplugging the device.
- Showing a wrong tide as if it were right. Missing data is shown as missing.
- Logging or committing the pairing PIN, Wi-Fi name or Wi-Fi password.

## What the owner sees

### First use

1. **Pairing screen.** QR code, `PROV_XXXXXX` and an 8-digit PIN, as in the spike.
   The PIN is random and new at every boot.
2. The owner picks a Wi-Fi network in Espressif's app. The screen says
   "Joining Wi-Fi", or "Wi-Fi failed" and returns to pairing if it was refused.
3. **Settings screen.** "Choose your station", a QR code for `http://<device IP>/`,
   and that address in text. It stays until a station is saved. There is no
   default station. *(My call: a wrong default looks like a working device.)*
4. On saving, the device loads the tides and starts showing screens.

### Every day

It shows the chosen screens in turn. After each power-up it first shows the
settings QR code for 20 seconds, so the page can always be reached again by
unplugging the device and plugging it back in. *(My call.)* The page is also at
`http://flowebb-xxxxxx.local/`, where `xxxxxx` matches the pairing name.

### Changing Wi-Fi

*(My calls, because the frame covers the buttons.)*

- The settings page has a "Set up Wi-Fi again" button, which asks to confirm.
- **Three quick restarts:** unplugging the device within 10 seconds of power-up,
  three times in a row, clears the saved Wi-Fi and opens pairing. This covers a
  changed router or password, when the page can't be reached.
- On the bench, holding BOOT for 3 seconds does the same.

All three keep the station and screen choices.

### Tide screen

As in the spike, which the owner has running: time at the top, height in feet
with a rising or falling arrow, the curve from 12 hours ago to 12 hours ahead
with "now" in the center, high and low times on the curve, and the next high or
low below. Times are the **station's** local time.

### Moon screen

From the approved "Tide gauge column" mockup: only the moon, no text.

- A dark disc (`#2a2c31`) on near-black (`#15171b`) with the lit part in warm
  white (`#efe9da`), matching the real phase now, redrawn every minute.
- The disc is 192 px across, centered, with smooth edges. *(My call: this leaves
  24 px inside the glass for the glow, which the mockup drew on the wood.)*
- When the moon is nearer than **365,000 km** (the mockup's rule), an amber glow
  (`#ffaa46`, fading outward) surrounds it. Otherwise there is a very faint
  warm-white one. The glow does not pulse.
- Waxing is lit on the right. For stations south of the equator it is mirrored,
  as on the website (ADR 0045).

### Settings page

One plain page that works in Safari on an iPhone, with no outside files:

```
FlowEbb tide gauge
Station   HYANNISPORT, MA                 (what is saved now)
          [ search by name, state or ID ]
            HYANNISPORT, MA · 8447605
Screens   [x] Tide chart   [x] Moon
Change every  [ 30 seconds v ]            (hidden with one screen)
[ Save ]
Set up Wi-Fi again
```

- Search runs on the phone. Every typed word must appear in the name, state or
  ID, ignoring case. It shows at most 30 matches and says when there are more.
- Interval: 10 s, 30 s (default), 1 min or 5 min. Both screens are on by default.
  At least one must be on.
- Saving reports success or a plain reason, and takes effect without a restart.
- There is no "near me": browsers only allow location on HTTPS pages.

## Constraints and checked facts

- **Board:** LCD GC9A01 on SCLK 10, MOSI 11, CS 9, DC 8, RST 12, backlight 40;
  BOOT on 0; 16 MB flash; 2 MB quad PSRAM. USB-C goes to a CH343 serial bridge, so
  `Serial` is UART0 (`ARDUINO_USB_CDC_ON_BOOT=0`).
- **Arduino core 2.0.17 scan bug:** its event task empties each Wi-Fi scan list
  before the setup code reads it, so the app finds no networks. The spike's
  linker wrap of `WiFiScanClass::_scanDone` fixes it and must be carried over.
- **The app lists devices by the `PROV_` prefix**, so the name keeps it.
- **Stations:** `stations(lat: 0, lon: 0, limit: 5000)` returns all 3,462 today.
  With `id name state latitude timeZoneOffset` it is 368 KB in 0.7 s. `state` is
  often empty, IDs are up to 7 letters and digits, names up to 40 characters, and
  48 stations are in the southern hemisphere.
- **The phone can't call the API itself.** It only accepts browser requests from
  the FlowEbb site, so the device passes the station list through.
- **Tides:** `startDateTime` and `endDateTime` are station-local times without a
  zone. Each prediction and extreme has a UTC `timestamp` (ms) and a station
  `localTime`. 62 hours is 621 points and 57 KB.
- ADR 0026 lists the API fields devices rely on. This device also reads
  `predictions { timestamp localTime height }`, `extremes.localTime` and
  `stations { id name state latitude timeZoneOffset }`.

## Approaches

**Choosing the station and screens** (the owner picked A):

- **A. Settings page on the device.** Firmware only, works on any phone on the
  Wi-Fi. No map. Anyone on the same Wi-Fi can open it.
- **B. Pick on flowebb.com and send it to the device.** Has the map and "near me",
  but needs website work as well as a device page. Can be added on top of A.
- **C. Our own phone app.** The smoothest, but a whole app to build and maintain.

**Where the code lives** *(my call)*: a second PlatformIO environment in
`firmware/`, not a separate project, so both devices share tested code such as
the fetch backoff.

**Moon calculation** *(my call)*: port the position, distance and illumination
parts of `web/src/utils/moon.ts` to C++, so the device and website agree. Adding
moon data to the API would mean a schema change and a moon that stops when the
internet does.

## How it works

Directory and class names are the builder's choice. The parts:

| Part | Does | Tested on the Mac |
|---|---|---|
| Settings | Holds station (ID, name, state, latitude), screens and interval; saves to flash; rejects bad values | validation |
| Wi-Fi setup | Bluetooth pairing, joining, forgetting | restart counting |
| Tide data | Asks for tides, parses them, keeps them in memory | parsing, refresh timing, local time |
| Moon | Phase, lit fraction, distance | yes, with the website test's published values |
| Screens | A list; each has an ID, a name, "can I draw now?" and "draw" | layout maths, which screen is next |
| Web page | Serves the page and endpoints | search matching |

**Tide data.** Fetch from 13 hours before now to 49 hours after. Refresh every
12 hours, when the station changes, or when less than 13 hours remain ahead.
Failures use the existing `FetchBackoff` delays (1 to 15 minutes) but never
restart the device. Parsing must finish before old data is replaced. Data for a
previous station is dropped as soon as the station changes. An answer with no
highs or lows and every height 0 counts as missing data: the API returns that
flat line when NOAA sends an empty list. *(My call, from the builder check.)*

**Station time.** The station's offset at any moment is `localTime` minus
`timestamp` of the nearest prediction, so clock changes are right without zone
rules on the device. The first request for a station uses the `timeZoneOffset`
saved from the station list. After that, the offset from the latest data is used.

**Endpoints.**

| Request | Result |
|---|---|
| `GET /` | The page, built into the firmware |
| `GET /api/settings` | Current settings, and the list of available screens |
| `POST /api/settings` | Validates and saves everything or nothing; 400 with a reason |
| `GET /api/stations` | The station list, streamed from the API; 502 if that fails |
| `POST /api/wifi/forget` | Clears Wi-Fi and restarts into pairing |

Changing requests must carry an `X-FlowEbb: 1` header, so an ordinary page from
another website, open on the phone, can't change the device. It does not stop DNS
rebinding (see ADR 0049). Station names are shown as text, never as HTML.
There is no password. *(My call: the risk is someone at home changing the station.)*
The server runs only after joining Wi-Fi, not during pairing.

**Wi-Fi stays on**, because the page must be reachable and the gauge is USB
powered. This differs from the "Wi-Fi off between updates" rule in
`firmware/CLAUDE.md`, which still holds for the LED device. The battery version
will need to revisit it.

**HTTPS certificates** are not checked, as on the current device: the data is
public. *(My call: keep both devices the same; improve both together later.)*

## When things go wrong

| Situation | Screen |
|---|---|
| Wi-Fi drops while running | Keeps showing screens; reconnects in the background |
| Saved Wi-Fi can't be joined at power-up | "Can't join Wi-Fi", with the three-quick-restarts instructions; keeps trying |
| Clock not set yet | "Getting the time" |
| No tides yet, or they don't cover now | Tide screen is skipped in the rotation. If it is the only one chosen, it says "No tide data" and that it is retrying |
| Tides not refreshed for over 24 hours | Tide screen shows its time in amber |
| Station has no predictions | Same as no tides, and it keeps retrying, because the API reports this like a temporary NOAA failure. The page says "No tide data for this station right now" |

The moon needs only the clock, so it keeps working without the API.

## Testing

- `pio test -e native` covers everything in the "Tested on the Mac" column. Moon
  values must match published ones as closely as the website's tests do.
- The page's search matching is tested with `node --test`, added to CI's
  `firmware-test` job.
- Both device builds must succeed locally. CI does not build them, as today.
- The spike's screenshot tool is kept. A capture never contains the real PIN.
- **On the board, by the owner or with their OK to flash:** pairing from a cleared
  board, choosing a station on an iPhone, both screens by eye, all three ways to
  reset Wi-Fi, and running overnight without a restart or falling memory.

## Finishing up

- Remove `firmware/spikes/lcd128/` in the same pull request.
- Add ADR 0049 for this device: second build, device-hosted settings, Wi-Fi always
  on, three-restart reset, and the scan bug. Update ADR 0026's field list,
  `firmware/CLAUDE.md`, `firmware/README.md` and `docs/architecture.md`.

## Left to the builder

File and class names, drawing details within the looks above, wording of short
messages, page styling, and how the page is embedded.
