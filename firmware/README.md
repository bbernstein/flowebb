# FlowEbb firmware: ESP32-S3 tide LED

An ESP32-S3 device that shows the tide with one NeoPixel LED. It fetches tide
data from the FlowEbb GraphQL API (`https://api.flowebb.com/graphql`) over
Wi-Fi, caches it, and sets the LED color from the current water level.

Rules for contributors and agents, and the API fields the device depends on,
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

5. Build and upload using PlatformIO:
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

CI runs `pio test -e native` on firmware PRs but does not build the ESP32
image, so run `pio run` before opening a PR.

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
