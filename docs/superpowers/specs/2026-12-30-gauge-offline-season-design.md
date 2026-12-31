# Tide gauge that runs a whole season offline: design

**Status:** approved by the owner on 2026-12-30. Not built yet.

**Date:** 2026-12-30

Items marked *(my call)* were chosen by Claude, not the owner.

## Intent

Gauges will run in vacation homes for a full season. Wi-Fi or internet may fail
with nobody there to fix it. The gauge must keep showing correct tides, and
recover by itself when the connection returns.

## Goals

- Correct tides for at least a whole summer with no connection. Target: 13
  months from the last download *(my call)*.
- Never needs a person to recover after the internet, router or power returns.
- Never stops trying to reconnect.

## Non-goals

- Updating the firmware over the internet (its own design, see below).
- Running without mains power. The LED device.

## What was measured (2026-12-30, production API)

- The API accepts up to 30 days per request, so a year is a series of requests.
  No backend change is needed.
- Highs and lows for 52 weeks: 1,407 turns, 128 KB of JSON, 7 seconds in total.
- The full 6-minute curve for 28 days: 295 KB, 1.2 s. 7 days: 74 KB, 0.3 s. A
  year is about 4 MB, downloaded in pieces.
- NOAA already answers for December 2028.
- A curve drawn only from highs and lows was off by up to 1.2 ft in Seattle, 1.1
  in Galveston and 0.6 in Boston (one month, 6 stations; mean 0.04 to 0.21 ft).

## Design

- **Store the full curve.** 6-minute heights at 2 bytes each are about 190 KB
  for 13 months, plus about 12 KB of highs and lows. The flash has an unused
  3.4 MB data area. Only the days around now are held in memory.
- **Clock changes:** store the station's UTC offset with the data, so daylight
  saving time is right while offline.
- **Download** in 7-day pieces, nearest days first, so the screen works after
  the first piece. Off the drawing loop, with pauses between pieces. A power cut
  or dropped link continues from the last whole piece.
- **Keep it full:** once a day, at a random time per gauge, add the days that
  are missing at the end; once a month, replace everything piece by piece.
  Old data is deleted only after its replacement is safely stored.
- **Changing station offline** isn't possible from the website, and a station
  chosen on the gauge's page has no tides until it is online again.
- **Screen:** show saved tides at power-up without waiting for Wi-Fi, if the
  time is known. Today an offline start stays on "Can't join Wi-Fi". The time
  turns amber after 30 days without contact, instead of 24 hours *(my call)*:
  predictions are calculated far ahead and don't go stale in days.

## Retries: never give up

| What failed | Today | New *(my call)* |
|---|---|---|
| Joining Wi-Fi | every 30 s, forever | every 30 s for 10 min, then every 5 min, forever |
| Reaching FlowEbb | 1 min, doubling to 15 min, forever | 1 min, doubling to 1 hour with random variation, forever |
| Still offline after 24 hours | nothing | restart the Wi-Fi radio once a day, keeping the clock and screens |

There is no retry limit, because a limit would leave a gauge dead until someone
visits. Random variation stops gauges returning all at once after an outage.

## The clock is the weak point

- While powered, the clock only drifts: at a typical crystal accuracy of 10
  parts per million, about 2 minutes over 4 months. Even 4 times that is about 7
  minutes, which is acceptable for tides.
- **After a power cut the gauge forgets the time.** If the internet is also down
  it can't show tides, however much data it has.
- **Clock module (owner, 2026-12-30):** the design includes a small
  battery-backed clock (DS3231 type with a coin cell, a few dollars) on the
  board's I2C pins (GPIO6 and GPIO7). The first prototype may not have one.
- **One firmware for both.** The gauge looks for the module at every start, with
  no build option or setting. With it, the time is read at power-up and
  corrected each time the internet gives the time. If the module reports that
  its own power failed, its time is not trusted.
- **Without it,** everything else works the same. Only after a power cut with no
  internet does the screen say it needs the internet to get the time. The tides
  return once it does.
- Confirm the wiring against the board's schematic, and what is reachable inside
  the walnut frame, before buying. The module can be tested only once there is
  one; until then its logic is covered by native tests, and that is stated in
  the docs.

## A fault to fix with this: power flickers can erase the Wi-Fi

Three power-ups in a row, each under 10 seconds, clear the saved Wi-Fi (ADR
0049). A storm that makes the power flicker could do that in an empty house, and
the gauge would wait for pairing until someone came. Change: three quick
restarts open pairing for 15 minutes but keep the old Wi-Fi. If nobody pairs, the
gauge goes back to it *(my call)*.

## Cost

- Flash: under 6% of the unused data area.
- API: about 57 requests for the first fill, about 100 a month after. Well under
  1 US cent a month per gauge, to confirm while planning.

## Testing

- Native tests: storage format, resuming, top-up and replacement, offset changes,
  retry timing, which screen shows when offline, pairing timeout, and the clock
  module present, absent, or with failed power.
- On the board: a year's fill, power cuts during it, starting with no Wi-Fi, a
  week offline, a flicker test, and measured clock drift.

## Not covered: firmware updates over the internet

Gauges can be updated only by USB cable today. The flash layout already has room
for two firmware copies, so updates over the internet are possible later. They
need signed files, automatic return to the old version if the new one fails, and
a gradual release. Gauges would check hourly at their own random minute (owner,
2026-12-30: not all at once). Do this before gauges leave the owner's home,
because the first version must already contain it.

## Order

Approved: this design, then the website setup, then firmware updates. This
one needs no AWS change and protects gauges already in use.
