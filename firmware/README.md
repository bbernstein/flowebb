# FlowEbb firmware: ESP32-S3 tide devices

This project builds two devices: a tide LED device and a tide gauge with a
round LCD. This page is about the LED device, except the
[Tide gauge](#tide-gauge-round-lcd) section.

The LED device is an ESP32-S3 that shows the tide with one NeoPixel LED. It
fetches tide data from the FlowEbb GraphQL API
(`https://api.flowebb.com/graphql`) over Wi-Fi, caches it, and sets the LED
color from the current water level.

Rules for contributors and agents, and the API fields the devices depend on,
are in [`CLAUDE.md`](CLAUDE.md).

## Features

- Real-time tide tracking using online tide API
- Visual tide status indication using NeoPixel LED
- Automatic time synchronization via NTP
- Persistent storage of tide data
- Automatic recovery and failsafe mechanisms
- Wi-Fi connectivity with connection monitoring

## Hardware Requirements

- ESP32-S3 development board (tested with ESP32-S3-DevKitM-1)
- WS2812B NeoPixel LED
- USB-C cable for programming
- Power supply (via USB or external)

## Dependencies

- PlatformIO IDE
- Arduino framework for ESP32-S3
- Required libraries (automatically installed via PlatformIO):
  - Adafruit NeoPixel
  - Arduino_JSON

## Setup Instructions

1. Clone the FlowEbb monorepo and enter the firmware directory:
   ```bash
   git clone https://github.com/bbernstein/flowebb
   cd flowebb/firmware
   ```

2. Copy and configure Wi-Fi credentials:
   ```bash
   cp src/config/wifi_credentials.h.template src/config/wifi_credentials.h
   ```
   Edit `src/config/wifi_credentials.h` with your Wi-Fi credentials. Keep
   `TIDE_API_ENDPOINT` as `https://api.flowebb.com/graphql` unless you run your
   own backend. This file is gitignored; never commit it.

3. Configure your location:
   Edit `src/config/config.h` and update:
   - `LATITUDE` and `LONGITUDE` for your location
   - `TIDE_STATION_ID` with your nearest NOAA tide station ID
   - Time zone settings (`GMT_OFFSET_SEC` and `DAYLIGHT_OFFSET_SEC`)

4. Run the host unit tests (no device needed):
   ```bash
   pio test -e native
   ```

5. Build and upload the LED device (the default build; the gauge needs
   `-e gauge`):
   ```bash
   pio run -t upload
   ```

6. Monitor serial output (115200 baud):
   ```bash
   pio device monitor
   ```

## LED Indicators

The color tracks the water level between the surrounding low and high
([0031](../docs/decisions/0031-led-color-semantics.md)):

- Red at low water, green at high water, blended in between. A rising tide
  moves red → green; a falling tide moves green → red.
- A faint blue component follows a slow wave (a random 30–60 second period),
  as a sign the device is alive.

The main loop stays awake. It fetches new tide data only when the cached data
is stale, and backs off after failed fetches
([0039](../docs/decisions/0039-firmware-fetch-backoff-and-cache-validation.md)).
Deep sleep is currently off; see [0027](../docs/decisions/0027-deep-sleep-programming-guard.md)
before re-enabling it.

## Configuration

Key configuration files:
- `src/config/config.h`: General configuration settings
- `src/config/wifi_credentials.h`: Network and API credentials
- `platformio.ini`: Build configuration and library dependencies

## Development

To modify or extend this project:

1. Main application logic is in `src/main.cpp`
2. LED control logic is in `src/display/LedController.cpp`; level-to-color math is in `src/display/TideInterval.cpp`
3. The GraphQL request and response parsing are in `src/services/TideService.cpp`
4. Data models are in `src/models/`
5. Host unit tests are in `test/native/` (`pio test -e native`). Keep testable
   logic free of `Arduino.h` so it can run there
   ([0037](../docs/decisions/0037-firmware-host-unit-tests.md)).

CI runs the host tests and the gauge's settings page tests on firmware PRs but
does not build the ESP32 images, so run `pio run` and `pio run -e gauge` before
opening a PR.

## Troubleshooting

1. LED not working:
   - Check LED_PIN configuration in config.h
   - Verify NeoPixel connections
   - Try adjusting BRIGHTNESS setting

2. WiFi connection issues:
   - Verify credentials in wifi_credentials.h
   - Check WiFi signal strength
   - Monitor serial output for connection status

3. No tide data:
   - Verify TIDE_STATION_ID is correct
   - Check API endpoint configuration
   - Monitor serial output for API responses

## Tide gauge (round LCD)

A second build in this project, for the Waveshare ESP32-S3-LCD-1.28 (non-touch,
round 240x240 LCD). It shows a tide chart and the moon, and you choose its
station on app.flowebb.com or on a settings page served by the device. It stores about 13 months of
tides, so it keeps working for a season if Wi-Fi or internet fails. Its code is
in `src/gauge/`. See ADR
[0049](../docs/decisions/0049-gauge-round-display-firmware.md),
[0052](../docs/decisions/0052-gauge-offline-season.md),
[0053](../docs/decisions/0053-device-settings-by-private-link.md) and
[0054](../docs/decisions/0054-gauge-led-column-hardware.md) (the planned LED
column, light sensor and power, all wired to header H2; no firmware yet).

**Partly tested on the board (2026-12-16).** Both screens, saving settings and
keeping them across a restart, and the settings server work. Still untested:
pairing from cleared Wi-Fi, the three ways to reset Wi-Fi, losing the router or
internet, and a long run. ADR 0049 has the details. One question is open:
whether a quick unplug counts as a power-up. Only a power-on reset counts
towards the three quick restarts below, and the board may report a brownout
instead.

**Not yet tried on a board:** everything added for running offline (stored
tides, background downloads, retries, the clock module, and keeping the old
Wi-Fi after quick restarts), and for setup from the website (the private link, its
QR code, and the checks for settings). ADR 0052 and 0053 list the checks still to
do.

### Build and flash

```bash
pio run -e gauge
pio run -e gauge -t upload --upload-port <WCH port>
```

Always pass `-e gauge`. A bare `pio run -t upload` builds and flashes the LED
device, because that is the default build. If both devices are plugged in, check
which port is which (`pio device list`) before uploading. Use the WCH port
(`/dev/cu.wchusbserial...` on a Mac): Apple's `cu.usbmodem...` driver failed on
esptool writes with an earlier board.

The gauge does not use `wifi_credentials.h`. Wi-Fi is set up from the phone.

### First use

1. Install Espressif's free "ESP BLE Provisioning" app on the phone.
2. The screen shows a QR code, a name like `PROV_XXXXXX` and an 8-digit PIN. In
   the app, scan the code. If scanning fails, pick the `PROV_` device by name
   and type the PIN. The PIN is new at every boot.
3. Pick a 2.4 GHz Wi-Fi network (the chip has no 5 GHz) and enter its password.
4. The screen then says "Choose your station" with a QR code and an address. Scan
   the code to choose on the map at app.flowebb.com, or open the address, the
   gauge's own settings page, on a phone on the same Wi-Fi.

### Settings page

The page is at `http://<address on the screen>/`, or
`http://flowebb-xxxxxx.local/` where `xxxxxx` matches the `PROV_` name. It has
no password, so anyone on the same Wi-Fi can open it. Search for a station by
name, state or ID, choose the screens (tide chart, moon), and how often to change
between them (10 s, 30 s, 1 min or 5 min). Saving takes effect at once and is
kept across restarts. There is no default station: until one is saved the
screen keeps asking for one.

Choosing a different station deletes the stored tides and downloads the new
station's, so it needs the internet. While a tide download or a check for website
settings is running, the station list can take longer to load, or fail; try again.

After each power-up, once it has joined Wi-Fi, the screen shows the QR code and
the page's address for 20 seconds, unless a station was saved since power-up. So
the page can always be reached again. The page doesn't answer in the first 10 seconds after
power-up; it loads once they are over.

### Settings from the website

Scan the QR code, pick a station on the map, and press "Send to gauge". This also
works away from home once the gauge is linked. The gauge asks FlowEbb for new
settings:

- once after joining Wi-Fi at power-up, so unplugging it and plugging it back in
  brings a change at once;
- then every hour, at a random time after power-up;
- every 5 seconds while it says "Choose your station", for the first 10 minutes.

After failures it waits 1 minute, then longer, up to 15 minutes. If the station list
is loading it tries again 10 seconds later, and opening the gauge's own page holds
off new checks for 10 seconds, so that the station list can load. It keeps its settings when FlowEbb can't
be reached.

The gauge applies each setting sent from the website once. A change on its own page
stays until the next one is sent. If the gauge was offline when the website sent
something, that replaces a change made on its own page in the meantime.

The serial monitor shows each check as `Website settings: <HTTP status>, <result>`.
The result is `applied`, `nothing new`, `can't use these settings`,
`no usable answer` or `could not save`.

### Private link

The QR code opens `https://app.flowebb.com/#d=<secret>`. The gauge makes the
secret from 16 random bytes the first time it is on Wi-Fi and keeps it in flash.
Anyone who has the link can change the gauge, so treat a photo of the code like a
password. The gauge never prints or serves the link; only its own screen shows
it. "Make a new private link" on the settings page replaces it and cuts off every
phone and browser linked before; unplug the gauge and plug it back in to see the
new code. Resetting Wi-Fi keeps the link.

After making a new link, scan the new code and remove the old gauge from the
website. The website can't tell that the old entry is dead: sending to it says
"Sent", but no gauge reads it.

If the link can't be saved in flash, the QR code opens the settings page instead,
and the gauge tries again at the next power-up.

### Stored tides and working offline

The gauge keeps this week and the next 57 in its flash. It downloads them one
week at a time in the background, nearest first, while the screen and the page
keep working. The 58th week follows 12 hours after the rest. After that it
downloads one week every 12 hours, so all of them are replaced about once a
month. A week that came with gaps is stored anyway and asked for again between
those turns, except the farthest, which waits for its turn. A power cut
continues from the last whole week.

A passing flash error doesn't need a restart. After a failed write the gauge
keeps this week and the next in memory, and tries flash again with every
download. While online, the next one comes within about 12 hours. A file it
can't read is kept and tried again every hour while its week is around now. The
serial monitor says when writing starts to fail and when it works again.

Without internet it shows the stored tides, and catches up by itself when the
connection returns. It only needs to know the time:

| Situation | Screen |
|---|---|
| Wi-Fi or internet lost while running | Stored tides and moon, as before |
| Power-up without Wi-Fi, time known (clock module) | Stored tides and moon at once |
| Power-up without Wi-Fi, time unknown | "Joining Wi-Fi", then "Can't join Wi-Fi" after 30 s |
| Power-up with Wi-Fi but no internet, time unknown | The QR code, "Getting the time", then "Can't get the time / Needs the internet" 2 minutes after joining |

A board without a clock module forgets the time when the power is cut, so it
needs the internet once after that. If no chosen screen has anything to show
(say only the tide chart is on and none is stored for now), a gauge that has not
joined Wi-Fi since power-up shows the Wi-Fi screens.

The tide screen's time turns amber if the gauge has downloaded no tides for 30
days. Download times in the future, from when the clock was wrong, don't count.

It never stops retrying:

- Wi-Fi: every 30 s for the first 10 minutes, then every 5 minutes.
- A failed download: again within a minute, then with waits that double to at
  most 1 hour, varied at random so that many gauges don't return at once.
- No answer from FlowEbb for a day: it turns the Wi-Fi radio off and on, at most
  once a day.

### Clock module (optional)

A DS3231 battery-backed clock module with a coin cell lets the gauge know the
time after a power cut with no internet. **Not yet tried on a board; check the
schematic first.**

| Module | Board |
|---|---|
| VCC | 3V3 |
| GND | GND |
| SDA | GPIO6 |
| SCL | GPIO7 |

The board's motion sensor shares those two pins. There is nothing to set: the
gauge looks for the module at every start, up to five times in 0.2 s, and
corrects it each time the internet gives the time. It ignores the module's time
if the module says it lost power. The serial monitor says `Clock module: found`,
`found, time not set` or `not found`.

### Resetting Wi-Fi

All of these keep the station and screen choices, and open pairing again:

- Unplug the device within 10 seconds of power-up, three times in a row, then
  plug it in. Use this when the router or password changed and the page can't be
  reached. The "Can't join Wi-Fi" screen says so. The old Wi-Fi is kept: if no
  new network is joined within 15 minutes, the gauge goes back to it, so
  flickering power can't strand it. The 15 minutes start again when the app
  sends Wi-Fi details, and after a power cut.
- The "Set up Wi-Fi again" button on the settings page. This clears the old
  Wi-Fi for good.
- On the bench, hold BOOT (GPIO0) for 3 seconds. This also clears it for good.

### While it runs

- The screen and page keep working while tides download and while the gauge checks
  for website settings. They pause while the phone is getting the station list.
- The tide screen is skipped when no tide is known for the present moment, for
  example because the data has a hole there. The moon keeps working.
- Every 10 minutes it logs its uptime, free heap, lowest free heap, the number
  of weeks stored and the hours since FlowEbb last answered, to check a long run
  for restarts and falling memory.
- Serial monitor (115200 baud): send `w` while pairing to check the Wi-Fi scan
  (it prints a count, not network names); `1` or `2` shows the tide or moon with
  made-up data, and `0` goes back to the real screens. Made-up data also ends by
  itself after 60 seconds.

### Screenshots

```bash
~/.platformio/penv/bin/python tools/gauge_screenshot.py <port> out.png [WAIT_S [KEY]]
```

Saves what the LCD shows as a PNG. Opening the port restarts the board, so it
waits first (use about 40 seconds to see the real screens). The board reports
that restart as a power-on, so treat it like unplugging: three in a row within
10 seconds of starting open pairing (the old Wi-Fi comes back after 15 minutes
if nobody pairs). A capture of the pairing screen always shows PIN 00000000, and
the QR code holds a made-up link, never the real ones. If the gauge has no private
link, the code holds its page's address, as on the LCD.

### Tests

`pio test -e native` covers the logic in `src/gauge/core/`, and
`node --test test/web/search.test.mjs` covers the page's search. Neither needs a
board.

## Contributing

Work on a branch of the FlowEbb monorepo and open a PR. See the root
[`CLAUDE.md`](../CLAUDE.md) for repo rules.

## License

The firmware is licensed under the MIT License; see [`LICENSE`](LICENSE).

## Acknowledgments

- NOAA for tide data
- Adafruit for NeoPixel library
- ESP32 community for various examples and inspiration

## Project Structure

```
firmware/
├── src/
│   ├── main.cpp          # setup/loop
│   ├── config/           # config.h and the Wi-Fi credentials template
│   ├── display/          # LED control and level-to-color math
│   ├── models/           # tide data and extremes
│   ├── services/         # Wi-Fi, NTP time, GraphQL tide fetch, fetch backoff
│   ├── storage/          # Preferences persistence
│   └── utils/            # JSON helpers
├── lib/                  # project libraries (none today)
├── test/native/          # host-side Unity tests
└── platformio.ini        # esp32-s3 env (default) and native test env
```
