# 0054: The tide gauge's LED column, light sensor and power are wired to header H2

**Status:** Accepted (hardware plan; no firmware yet; partly checked on the board)

**Date:** 2027-01-01

## Context

The tide gauge ([0049](0049-gauge-round-display-firmware.md)) is a walnut device
with an LED column under the round screen. 0049 built the screen part and left
out the LED strip, the light sensor, dimming and battery. This record fixes the
hardware for those parts, so the firmware that drives them has settled pins and
parts to target. The gauge design spec and plan of 2026-12-16 left GPIO16 unused as
the future LED data pin, taken from an early build guide. This record
supersedes that: LED data is GPIO5. With the owner's approval, both documents
were corrected in place (an exception to the rule against rewriting past
plans and specs), with a pointer here.

## Decision

### Parts

- **Controller and moon screen:** the Waveshare ESP32-S3-LCD-1.28, non-touch,
  as in 0049. It also drives the LED column; no second processor.
- **LED column:** SK6812 RGBW strip, 144 LEDs/m, 5 V, natural white. LEDs are
  6.94 mm apart, so the column looks continuous, like the "Tide gauge column"
  mockup.
- **Diffuser:** an aluminium U-channel with a milky cover, cut to length. Its
  inside width must fit the strip: most 144/m RGBW strips are about 12 mm wide,
  so the channel needs 12-13 mm inside. A channel 10 mm or more deep blends the
  LEDs into one glow. The channel also carries heat away.
- **Level shifter:** SN74AHCT125N. GPIO5 is 3.3 V logic and not 5 V tolerant; the
  buffer drives the strip one way only, so the strip's 5 V never reaches the pin.
  Pin 1 (1OE) to GND, pin 2 from GPIO5, pin 3 through 330 ohms to the strip's DIN,
  unused inputs to GND and unused enables to 5 V, 0.1 uF across pins 14 and 7.
- **Light sensor:** a VEML7700 breakout on the board's I2C bus. The bus already
  holds the board's QMI8658 motion sensor (0x6B) and, when fitted, the
  optional DS3231 clock (0x68, [0052](0052-gauge-offline-season.md)); the
  VEML7700 is 0x10, so none clash. The sensor is optional in the same way: the
  firmware checks for it at start-up and keeps a fixed brightness without it.
- **Power:** one USB-C breakout with 5.1 kOhm CC resistors, so a USB-C brick
  and a C-to-C cable supply 5 V without any negotiation. VBUS goes through a 2 A resettable fuse to one
  5 V rail feeding the board's VSYS, the level shifter and the strip, with
  1000 uF across the strip's supply. Strip current does not pass through the
  board. The fuse is a PTC rated to hold 2 A, which sets the current cap below.

### Pins: every wire on header H2

| Header pin | Signal | Use |
|---|---|---|
| H2.1 | GND | Power board ground |
| H2.2 | GND | Sensor ground |
| H2.3 | VSYS | 5 V in |
| H2.4 | 3V3 | Sensor power |
| H2.5 | GPIO6 | I2C SDA (sensor, motion sensor, clock) |
| H2.7 | GPIO7 | I2C SCL |
| H2.20 | GPIO5 | LED data, to the level shifter |

- **Not GPIO8 (H2.9):** it is LCD_DC, the display's command/data line.
- Free H2 alternatives for LED data: GPIO4 (H2.18), GPIO13 (H2.19), GPIO2
  (H2.14). Avoid GPIO0 and GPIO3, which are read at startup, and GPIO1
  (H2.12, battery voltage).
- The firmware takes the LED pin and LED count as settings, not constants.

### Sizes

One firmware build serves every size. The LED count, channel order (RGBW or
RGB) and a current cap for the strip are settings. The firmware estimates the
strip's draw from the colours it sends and scales brightness so the estimate
never passes the cap.

- **The cap defaults to 1.0 A and cannot be set above 1.2 A.** The board, screen
  and Wi-Fi take up to about 0.35 A from the same fuse. 1.2 + 0.35 A stays under
  the fuse's 2 A hold with room for the hold to drop in a warm enclosure. The
  1.0 A default keeps the total under 1.5 A. Setting the cap above 1.0 A
  (at most 1.55 A in all) needs a brick that offers 3 A.
- **The brick must offer at least 1.5 A at 5 V.** A USB-C source advertises
  Default (500 or 900 mA), 1.5 A or 3 A on its CC pin, and a Default source
  would brown out or limit current under the gauge's load. Most USB-C chargers
  advertise 3 A, but the build guide names a 5 V 3 A brick rather than "any
  brick". The breakout does not expose CC, so the firmware can't tell which
  kind it has; on a weaker source, lower the cap.
- **Accepted:** large models never reach full white. One LED can draw about
  80 mA at full white, so 48 LEDs could ask for nearly 4 A; the gauge is meant
  for low, room-friendly brightness, and the cap only limits the brightest
  scenes.
- Raising the cap beyond 1.2 A means a larger fuse and a brick known to supply
  3 A, and a new record.

| Model | LEDs | Column |
|---|---|---|
| Mini | 32 | 222 mm |
| Standard | 48 | 333 mm |
| Large | 72 | 500 mm |

### Rules

- **Never power the board from two places at once.** Waveshare's docs for the
  touch variant say VSYS and 3.3 V become outputs while the board's USB-C is
  connected. Unplug the main supply before flashing over the board's USB-C.
- **Never power the sensor from 5 V.** Adafruit-style breakouts pull SDA and SCL
  up to their supply, which would put 5 V on GPIO6 and GPIO7 and on the motion
  sensor and clock.

## Alternatives rejected

- **The ESP32-C3 round-screen board (ESP32-2424S012).** About 2 free pins on a
  small connector where 3 are needed, no PSRAM, and a different chip family from
  the rest of the firmware.
- **60 LEDs/m.** Visible dots and a taller device for the same number of steps.
- **Driving the strip straight from a 3.3 V pin.** Often works with SK6812, but
  is marginal; the buffer costs about a dollar.
- **GPIO16 (H1.15).** Free and usable, but it puts one wire on the other header.
- **A separate 3.3 V regulator for the sensor.** Not needed once H2.4 measured
  3.3 V (below). It stays the fallback if the load test fails.
- **E-ink for the moon.** Invisible in the dark and out of place next to glowing
  LEDs.

## Consequences

- **Checked on the board:** H2.4 reads 3.3 V with only the board's USB-C plugged
  in and no battery.
- **Not yet checked:** H2.4 under load (it should hold 3.2 V or more with 1 kOhm
  to GND); GND and VSYS positions with a meter; the strip, shifter and sensor
  together.
- **Note:** the header pin numbers come from the NuttX board documentation
  (`Documentation/platforms/xtensa/esp32s3/boards/esp32s3-ws-lcd128/index.rst`),
  which warns that Waveshare's pinout picture and schematic disagree. Its 3V3 row
  also labels H2.4 "BAT_ADC", which the 3.3 V reading shows is a copy error.
- **Note:** the per-LED figures (about 80 mA at full white, about 0.5-1 mA idle)
  and the 0.35 A for the board are from vendor listings and estimates, not
  measured. Measure them on the first build and adjust the cap's limits if
  needed.
- **Open:** whether a battery is standard or an option. The board's MX1.25
  socket and 1 A ETA6096 charger cover the board only; the strip would need a 5 V
  boost and a switch that cuts its idle draw. A 24-hour run was estimated at
  about 9-10 Ah. The always-on Wi-Fi in 0049 would need revisiting.
- The build guide and mockups live outside the repo, as linked from the gauge
  design spec. The guide follows this pin plan.

## Platforms

firmware. No backend, schema, web or infra change.

## Source

Summarized owner discussion, December 2026: parts choices, the H2 pin plan, and
the owner's multimeter reading of H2.4. Pin table from the NuttX documentation
named above; display and I2C pins also match Waveshare's wiki for the board.
