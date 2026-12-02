# 0045: The tide chart shows a daily moon row computed in the browser

**Status:** Accepted

**Date:** 2026-12-01

## Context

Spring tides (bigger ranges) follow new and full moons. Neap tides (smaller
ranges) follow the quarters. A moon close to Earth (perigee) makes tides bigger
still. Users want to see on the tide chart where the moon is in its phase
cycle and how close it is, so they know when to expect spring, neap or king
tides. This data does not depend on the station, and it must work at every zoom
level of the strip in [0042](0042-draggable-fixed-scale-tide-chart.md) and
[0043](0043-zoomable-tide-chart.md).

## Decision

- **Computed in the browser.** `web/src/utils/moon.ts` implements Meeus,
  *Astronomical Algorithms*: phase instants (ch. 49), perigee and apogee
  instants and distances (ch. 50), distance at any instant (ch. 47) and
  illuminated fraction (ch. 48). No dependency and no API field. Perigee time
  has the accuracy of Meeus ch. 50 and gets no numerical refinement. Measured
  against Espenak's table for Nov 2026 to Jan 2027, the error was under a
  minute. About 35 minutes is Meeus ch. 50's worst case, and the tolerance we
  accept (see Consequences).
- **A React SVG layer in the strip.** `MoonRow` draws one moon per
  station-local day at station-local noon, above the Highcharts plot, in strip
  pixels. It moves with the strip's transform and re-renders only when the
  window, scale or station changes, or when the tide data version changes
  (new station offsets can move a day's noon). It does not use the Highcharts renderer or
  tooltip. The row is a 44 px band: `PLOT_MARGIN.top` is 60 and `CHART_HEIGHT`
  is 344, so the plot keeps its height.
- **Reference instant.** Each day has one instant that sets its phase drawing,
  size, % lit and distance: the principal-phase instant if the day has one,
  else the apsis instant, else station-local noon. A full-moon day is drawn
  fully lit, and a king-tide day shows the distance the crown rule used.
- **Distance by size only.** The radius is linear in closeness: 8 px at
  406,700 km or farther, 12 px at 356,500 km or nearer, clamped.
- **Tags and crown.** The day with a principal phase gets a label ("New",
  "1st Q", "Full", "3rd Q"; short forms when day captions are short). A label
  that would run into the next day's moon (week zoom on a narrow phone) is
  dropped; the moon itself still shows the phase. The day
  with a perigee or apogee gets a "P" or "A" tag. A new or full moon under
  361,000 km gets a gold crown (a king tide, about 4 to 6 a year).
- **Southern stations.** The moon is mirrored when the station latitude is
  below zero. `TideChart` takes the latitude as a prop.
- **Details card.** Hovering (mouse) or tapping (touch) a moon opens a card in
  the viewport with the title, % lit, distance, a gauge from apogee to perigee
  and a countdown to the next perigee or apogee. The hit area is 36 px wide.
  Each moon has an `aria-label` with the same facts. The card is `aria-hidden`.
- **When the card closes.** On any view movement: drag, glide, wheel pan, arrow
  keys, Home, zoom, date jump and Now. Also on a station change. The
  once-a-minute follow-now tick does not close it. The card re-renders under
  its moon. While the view moves, a mouse resting over the row does not open
  cards as moons slide under it; hover works again after the settle. Taps are
  not affected.
- **One overlay at a time.** Opening a card hides the tide tooltip and
  crosshair.
- **Tooltip flip.** The tide tooltip flips below the point when "above" would
  cross the plot top, so it never covers the moons.

## Alternatives rejected

- **`astronomy-engine`.** Accurate, but a large bundle for four functions.
- **`suncalc`.** Its distance has one periodic term, so perigee and apogee can
  be off by about a day. It cannot search for phase or apsis instants.
- **A backend field.** A schema change and a backend deploy for data that never
  varies by station.
- **Highcharts-rendered moons.** Ties them to the Highcharts redraw cycle and
  its shared tooltip, and is harder to test.
- **An always-on distance line, ring or tinted row.** The owner tried them and
  chose size only.

## Consequences

- During a zoom gesture the strip's `scaleX` stretches the moons into ovals
  until the settle redraw. This is the same trade-off as the axis text.
- Perigee minutes can be off by up to about 35 minutes in the worst case
  (Meeus ch. 50; measured error was under a minute for Nov 2026 to Jan 2027),
  which rarely moves the "P" to another day.
- The card has no keyboard way to open it. Screen readers get the `aria-label`.
- No new dependency, no backend change, no schema change.

## Platforms

web

## Source

Design in `docs/superpowers/specs/2026-12-01-tide-chart-moon-row-design.md`.
