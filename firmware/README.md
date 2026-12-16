# ESP32-S3 Tide Tracker

This project builds two devices: a tide LED device and a tide gauge with a round LCD. This page is about the LED device, except the [Tide gauge](#tide-gauge-round-lcd) section.

An ESP32-S3 based tide tracking device that displays tide status using a NeoPixel LED. The LED color and animation indicate the current tide state (rising/falling) and time until the next tide extreme.

## Features

- Real-time tide tracking using online tide API
- Visual tide status indication using NeoPixel LED
- Automatic time synchronization via NTP
- Persistent storage of tide data
- Automatic recovery and failsafe mechanisms
- WiFi connectivity with connection monitoring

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

2. Copy and configure WiFi credentials:
   ```bash
   cp src/config/wifi_credentials.h.template src/config/wifi_credentials.h
   ```
   Edit `src/config/wifi_credentials.h` with your WiFi credentials and API endpoint.

3. Configure your location:
   Edit `src/config/config.h` and update:
   - `LATITUDE` and `LONGITUDE` for your location
   - `TIDE_STATION_ID` with your nearest NOAA tide station ID
   - Time zone settings (`GMT_OFFSET_SEC` and `DAYLIGHT_OFFSET_SEC`)

4. Build and upload the LED device using PlatformIO (this is the default build; the gauge needs `-e gauge`):
   ```bash
   pio run -t upload
   ```

5. Monitor serial output:
   ```bash
   pio device monitor
   ```

## LED Indicators

- Red -> Green: Rising tide
- Green -> Red: Falling tide
- Blue animation: Wave effect just to feel like the sea

## Configuration

Key configuration files:
- `src/config/config.h`: General configuration settings
- `src/config/wifi_credentials.h`: Network and API credentials
- `platformio.ini`: Build configuration and library dependencies

## Development

To modify or extend this project:

1. Main application logic is in `src/main.cpp`
2. LED control logic is in `src/display/LedController.cpp`
3. Tide data processing is in `src/services/TideService.cpp`
4. Data models are in `src/models/`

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
station on a settings page served by the device. Its code is in `src/gauge/`.
See [ADR 0046](../docs/decisions/0046-gauge-round-display-firmware.md).

**This firmware has not been tested on the board yet.** It has only been built,
and its logic and settings page tested, on a Mac. Two questions are open until
then:

- Does a quick unplug count as a power-up? Only a power-on reset counts towards
  the three quick restarts below, and the board may report a brownout instead.
- Does opening the serial port count as a quick restart?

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
4. The screen then says "Choose your station" with a QR code for the settings
   page and its address. Open it on a phone on the same Wi-Fi.

### Settings page

The page is at `http://<address on the screen>/`, or
`http://flowebb-xxxxxx.local/` where `xxxxxx` matches the `PROV_` name. It has
no password, so anyone on the same Wi-Fi can open it. Search for a station by
name, state or ID, choose the screens (tide chart, moon), and how often to change
between them (10 s, 30 s, 1 min or 5 min). Saving takes effect at once and is
kept across restarts. There is no default station: until one is saved the
screen keeps asking for one.

After each power-up, once it has joined Wi-Fi, the screen shows the settings QR
code for 20 seconds, unless a station was saved since power-up. So the page can
always be reached again. The page doesn't answer in the first 10 seconds after
power-up; it loads once they are over.

### Resetting Wi-Fi

This keeps the station and screen choices. Any of these opens pairing again:

- The "Set up Wi-Fi again" button on the settings page.
- Unplug the device within 10 seconds of power-up, three times in a row. Use this
  when the router or password changed and the page can't be reached. The screen
  says "Can't join Wi-Fi" and repeats this.
- On the bench, hold BOOT (GPIO0) for 3 seconds.

### While it runs

- Fetching tides pauses the screen and the page, normally for a few seconds and
  up to about 40 in the worst case.
- The tide screen's time turns amber if the tides are over 24 hours old. The tide
  screen is skipped when no tide is known for the present moment, for example
  because the data has a hole there. The moon keeps working.
- Every 10 minutes it logs its uptime, free heap and lowest free heap, to check
  a long run for restarts and falling memory.
- Serial monitor (115200 baud): send `w` while pairing to check the Wi-Fi scan
  (it prints a count, not network names); `1` or `2` shows the tide or moon with
  made-up data, and `0` goes back to the real screens. Made-up data also ends by
  itself after 60 seconds.

### Screenshots

```bash
~/.platformio/penv/bin/python tools/gauge_screenshot.py <port> out.png [WAIT_S [KEY]]
```

Saves what the LCD shows as a PNG. Opening the port restarts the board, so it
waits first (use about 40 seconds to see the real screens). A restart may count
as unplugging: three in a row within 10 seconds of starting clear the saved
Wi-Fi. A capture of the pairing screen always shows PIN 00000000, never the real
one.

### Tests

`pio test -e native` covers the logic in `src/gauge/core/`, and
`node --test test/web/search.test.mjs` covers the page's search. Neither needs a
board.

## Contributing

1. Fork the repository
2. Create your feature branch
3. Commit your changes
4. Push to the branch
5. Create a Pull Request

## License

This project is licensed under the MIT License - see the LICENSE file for details.

## Acknowledgments

- NOAA for tide data
- Adafruit for NeoPixel library
- ESP32 community for various examples and inspiration

## Project Structure

```
esp32-tide-tracker/
├── src/
│   ├── main.cpp           # Main application code
│   ├── config/           # Configuration files
│   ├── display/          # LED control code
│   ├── models/           # Data structures
│   ├── services/         # Core services
│   ├── storage/          # Data persistence
│   └── utils/            # Utility functions
├── lib/                  # Project libraries
├── include/             # Header files
├── test/                # Test files
└── docs/                # Documentation
```
