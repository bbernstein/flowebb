# Spike: tide curve on the ESP32-S3-LCD-1.28

**Throwaway.** This checks that the Waveshare ESP32-S3-LCD-1.28 (non-touch) can
take Wi-Fi details over Bluetooth, fetch tides, and draw them on its round LCD.
It is separate from the LED device firmware in `firmware/src/`. Keeping any of
it is a new decision and needs a design first.

## Try it

1. `pio run -t upload --upload-port /dev/cu.wchusbserial…` (use the WCH port;
   Apple's `cu.usbmodem…` driver failed on esptool writes with the last board).
2. Install Espressif's free "ESP BLE Provisioning" app on the phone.
3. In the app, scan the QR code on the screen. If scanning fails, pick the
   `PROV_…` device by name and type the 8-digit PIN shown below the code.
4. Pick a 2.4 GHz Wi-Fi network (the chip has no 5 GHz) and enter its password.

The screen then shows the tide from 12 hours ago (left) to 12 hours ahead
(right), with now in the middle. Wi-Fi details stay on the board across
restarts. Hold BOOT for 3 seconds to clear them and set up again.

## Development

- `pio test -e native`: unit tests for `src/ChartMath.h`. CI does not run them.
- `~/.platformio/penv/bin/python tools/screenshot.py PORT out.png`: save the
  screen as a PNG. Add `d` to toggle a made-up curve that needs no Wi-Fi. A
  screenshot of the setup screen always shows PIN 00000000, not the real one.

- Send `w` over serial during setup to run the same network scan the phone app
  asks for. It prints how many networks setup found, not their names.

## Choices

- Setup: Espressif's app, not our own page. Safari on iPhone has no Web
  Bluetooth. The app sends the password encrypted, using the PIN.
- Station 8447525 and its time zone are fixed in `src/main.cpp`.
- HTTPS certificates are not checked, same as the current device firmware.
- LCD pins: SCLK 10, MOSI 11, CS 9, DC 8, RST 12, backlight 40
  ([Waveshare docs](https://docs.waveshare.com/ESP32-S3-LCD-1.28)).
- GPIO48, which the LED device uses for its LED, is the motion sensor interrupt
  on this board. The LED strip will need another pin.

## Results

2026-12-16, on the owner's board: flashing over the WCH port works, 2 MB PSRAM is
detected, and Bluetooth setup starts. Captures of the setup screen and the demo
curve look right.

First pairing: Bluetooth connected, but the app found no networks. Arduino core
2.0.17's event task reads each finished scan, which empties the list before the
setup code reads it. On the first scan after boot it won the race 4 times out of
4 (the radio found 5 networks, setup saw 0). `platformio.ini` now wraps that call
out; the first scan then worked on 6 boots out of 6. Any real firmware that uses
Bluetooth setup on this core needs the same fix.

The owner then paired a phone, and the live chart matched the API (3.2 ft at
4:54pm, high at 5:08pm).
