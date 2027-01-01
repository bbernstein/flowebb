# 0052: The tide gauge stores 13 months of tides and runs without Wi-Fi

**Status:** Accepted (amended by 0053; not yet tried on a board)

**Date:** 2026-12-30

**Note (2026-12-31):** since [0053](0053-device-settings-by-private-link.md) the
download task also checks for settings sent from the website. A download can wait
for one such check, and the station list for the settings page can wait for one
too. Any HTTP answer to a check, even an error, also counts as an answer from
FlowEbb for the daily radio restart.

## Context

Gauges will run in vacation homes for a whole season, where Wi-Fi or internet
can fail with nobody there to fix it. The gauge in
[0049](0049-gauge-round-display-firmware.md) held under three days of tides in
memory, showed nothing after a restart without Wi-Fi, and lost its Wi-Fi if
power flickered three times.

## Decision

This replaces 0049's "Tide data", "Three quick restarts clear the Wi-Fi" and,
for tides, "The loop waits while the device talks to the API".

### Stored tides

- Heights every 6 minutes, and the highs and lows, for the current week and 57
  ahead. A week is `floor(unix seconds / 604800)`. Heights are feet, stored as
  hundredths in 16 bits.
- One checked file per week (about 4 KB) in the flash data partition
  (LittleFS), formatted on first use or if it can't be mounted. A new file
  replaces the old one only after it reads back right, so a power cut leaves
  whole weeks.
- Each week stores the station's UTC offsets, so daylight saving is right while
  offline.
- Only the days around now are held in memory.
- Choosing another station deletes all the files.
- Nothing is deleted for age at start-up, because the clock may be wrong then.
  Weeks that are over are deleted when a new week is saved.
- If flash can't be used, the current and next weeks are kept in memory.
- A failed write counts only until one works. Every new download is still
  written, and the first success also writes the weeks only memory held and
  brings back the 57 weeks ahead. With only two weeks to refresh, the next
  download, and so the next try, can be 12 hours away. If flash can't be mounted
  at power-up, it isn't tried again until the next one.
- A file is deleted as damaged only if its bytes were read and are wrong. One
  that can't be read is kept. Its week counts as missing, so it is downloaded
  again if possible, and while it is around now the file is tried again every
  hour.

### Downloads

- One week per request, with 2 hours added at each end, in a task of its own,
  so the screen keeps moving. One secure connection at a time; the station list
  for the settings page waits up to 15 s for it.
- Missing weeks come first, nearest first, then an incomplete current or next
  week. The farthest week waits for the 12-hour turn below. A power cut continues
  from the last whole week.
- Every 12 hours one more week: the farthest one if it is missing, else the one
  fetched longest ago. All are replaced about once a month. The 12 hours count
  from the newest complete week, so one week that stays incomplete can't stop
  the refresh.
- While no such turn is due, incomplete weeks farther out are tried again,
  nearest first, instead of waiting a month. Before a due turn they would hold it
  up.
- After a failure the next candidate is tried, so one week that always fails
  can't block the others. When a turn comes due, this starts again at the first
  candidate, but the waits between downloads don't get shorter.
- Weeks outside the range, such as ones stored under a wrong clock, don't count.
- A tide request waits up to 30 s for an answer: weeks the API had not cached
  took up to 24 s when measured. The station list still waits 10 s.
- An incomplete answer never replaces a complete week.

### When a week is complete

A week is complete only if it has every height and no high or low is missing.
NOAA's request for highs and lows can fail alone, and the API then sends every
height but few highs and lows
([0050](0050-failed-noaa-requests-not-cached.md)). The gap is found from the
curve: between two known turns the water must not both rise and fall by more
than 0.4 ft. A time limit between turns would not work, because some places have
one tide a day.

The limit is 0.4 ft because for stations without 6-minute data the backend draws
the curve from the highs and lows, and it overshoots a turn by up to about
0.34 ft in simulations. The costs: a very small missing tide goes unnoticed,
and a very large, very unequal tide (made-up heights of 10, 7, 8 and -3 ft
overshoot by 0.43 ft) can still be judged incomplete. Such a week is still
stored and shown; it only costs repeat downloads.

### Retries never stop

- Wi-Fi: every 30 s for 10 minutes, then every 5 minutes.
- Downloads: after 1 minute, doubling to 1 hour, each wait randomly between half
  and all of that. After a good one, the next may start in 5 s.
- An incomplete answer for a week not stored yet counts as good, so gaps don't
  slow the first fill. One for a week already stored counts as a failure.
- Any answer, complete or not, counts as a failure if that download can't be read
  back after it was saved. An older copy of the week doesn't help: the week would
  be asked for again at once.
- After a day with no answer from FlowEbb the Wi-Fi radio is turned off and on,
  at most once a day. An error from the API counts as an answer. A request that
  got no answer, or an answer that can't be read, does not.

### Screens without Wi-Fi

With the time and saved tides, the gauge shows them without waiting for Wi-Fi.
Still no time 2 minutes after first joining Wi-Fi, it says "Can't get the time /
Needs the internet". The time on the tide screen turns amber after 30 days
without a download, instead of 24 hours: predictions are made far ahead. Download
times later than now, stored under a wrong clock, don't count.

### Optional clock module

A DS3231 on the board's I2C pins (SDA GPIO6, SCL GPIO7) keeps the time through a
power cut. One firmware serves gauges with and without it: it looks for the
module at every start, up to five times, 50 ms apart. The time is read at
power-up, unless the module says it lost power, and written after each internet
time sync.

### Quick restarts keep the old Wi-Fi

Three quick restarts, which flickering power can cause in an empty house, open
pairing but keep a copy of the old Wi-Fi in flash. If no new network is joined
within 15 minutes, the gauge takes the old one back and restarts. The 15 minutes
count from power-up or from the last Wi-Fi details from the phone, and also run
when pairing is not open, so a power cut just after wrong details can't strand
it. An existing copy is never overwritten. If no copy can be made, nothing is
cleared. The settings page button and holding BOOT still clear the Wi-Fi for
good.

## Alternatives rejected

- **Draw the curve from highs and lows only.** Off by up to 1.2 ft in Seattle in
  a month of checking.
- **A retry limit.** It would leave a gauge dead until someone visits.
- **A build option or setting for the clock module.** Two kinds of gauge to
  keep track of.

## Platforms

firmware. No schema or backend change. The gauge now asks for different windows
([0026](0026-device-graphql-contract.md)).

## Consequences

- The first fill is about 57 requests, and about 60 a month follow.
- Weeks that never become complete are asked for without end. In simulations a
  station where every week is like that costs about 33 requests a day, and each
  week is asked for at least every 11 days or so. One with only some such weeks
  costs up to about 44 a day, and its other weeks are still replaced about once a
  month, or every 40 days or so if many near weeks are like that.
- Such weeks slow the repair of incomplete weeks farther out, because every good
  download starts again with the nearest: a few hours with 3 of them, about a
  week with 10.
- Failing flash writes don't cause many downloads. In simulations, whether all
  writes fail or only those of far weeks, the gauge makes 2 to 4 requests a day,
  and up to about 44 if near weeks also stay incomplete.
- A week downloaded while the clock was ahead counts as due at once. If its
  requests then keep failing while others work, the gauge downloads about once
  every 30 s until the clock passes that time or the week is over. This isn't
  handled yet.
- After a power cut without a clock module, the gauge needs the internet to get
  the time before it can show the stored tides.
- Gauges are still updated only by USB cable.
- Some file system damage can make the storage library restart the chip. This
  isn't handled yet.
- CI doesn't build the gauge firmware, only its host tests. Run
  `pio run -e gauge` by hand.

## Not checked on a board yet

None of this has been run on a board.

- The first fill reaches 57 weeks, then 58 after 12 hours; time taken, lowest
  free heap, and the screen keeps moving meanwhile.
- Free stack of the download task.
- No watchdog restart during the first fill.
- Time to format the flash on the first start, and to delete all files on a
  station change.
- A power cut during the fill continues without starting over.
- Power-up with the router off, with and without a clock module: saved tides, or
  "Can't join Wi-Fi".
- Router on but no internet at power-up; then the internet back.
- Three quick restarts, then nobody pairs: back on the old Wi-Fi after 15
  minutes. The same with new pairing.
- The 15-minute return while Bluetooth pairing is running, and after wrong
  details plus a power cut.
- Wi-Fi rejoin, the settings page and mDNS after the daily radio restart.
- Changing station during a download.
- A week offline, comparing the clock with a phone at the end.
- The clock module, in every respect: there isn't one yet. Check the wiring
  against the board's schematic first.

## Source

Design in `docs/superpowers/specs/2026-12-30-gauge-offline-season-design.md` and
the plan `docs/superpowers/plans/2026-12-30-gauge-offline-season.md`.
