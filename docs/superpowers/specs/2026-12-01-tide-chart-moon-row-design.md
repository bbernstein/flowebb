# Tide chart: moon phase and distance row

Status: approved by the owner 2026-12-01. Web only; no backend or schema change.

Mockup (approved look): `docs/superpowers/mockups/2026-12-01-moon-row.html`
(open it in a browser; tap or hover a moon).

## Intent

Spring tides (bigger ranges) follow new and full moons, neap tides (smaller
ranges) follow the quarters, and a moon close to Earth (perigee) makes tides
bigger still. Users should be able to see, right on the tide chart, where the
moon is in its phase cycle and how close it is, so they know when to expect
spring, neap or king tides.

## Goals

- A **moon row** above the tide curve with **one moon per station-local day**,
  placed at **station-local noon**. Each day has one **reference instant** that
  sets its phase drawing, size, % lit and distance: the principal-phase instant
  if the day has one, else the perigee/apogee instant if it has one, else noon.
  So a full-moon day is drawn fully lit, and a king-tide day's distance is the
  one the crown rule used. *(My call, from the builder check.)*
- **Size shows distance.** The moon's radius scales linearly with closeness:
  8 px radius (16 px across) at 406,700 km or farther, 12 px radius (24 px)
  at 356,500 km or nearer, clamped.
- **Phase labels** on the day containing the exact instant of a principal phase:
  "New", "1st Q", "Full", "3rd Q", to the right of the moon. When day captions
  go short (`shortDayLabels(pxPerHour)`, a day narrower than 100 px) the labels
  go short too: "N", "1Q", "F", "3Q".
- **P / A tag** on the day containing the instant of perigee or apogee: a
  small rounded tag at the moon's top-right, "P" on blue (`#1565C0`), "A" on
  blue-grey (`#546E7A`, darkened from the mockup's `#78909C` for 4.5:1 text contrast), white bold letter.
- **King tide crown.** A new or full moon whose distance at the phase instant
  is under **361,000 km** gets a gold crown sitting on top of the moon on that
  day, and its phase label turns gold (`#9A6B00`). This is about 4–6 moons a
  year (5 in 2026: May 16, Jun 15, Jul 14, Nov 24, Dec 24 UTC).
- **Details on hover or tap.** Hovering (mouse) or tapping (touch) a moon opens
  a card:
  - Title: on a principal-phase day, the phase name plus its exact station-local
    time ("**Full moon** · Wed Dec 23, 6:28 PM"); otherwise the phase name for
    noon ("Waxing crescent", "Waxing gibbous", "Waning gibbous", "Waning crescent")
    and the date.
  - "NN% lit".
  - King-tide days only, in gold: "♛ King tide: full (or new) moon near perigee.
    Expect extra-high highs and extra-low lows over the next ~3 days."
  - "**380,400 km** away" (rounded to 100 km), and a gauge: a bar from
    "Farthest (apogee)" on the left to "Closest (perigee)" on the right, with a
    marker at that day's closeness.
  - Trend line: "↘ Getting closer · perigee Thu Dec 24 (in 6 days)" or
    "↗ Moving away · apogee Fri Dec 11 (tomorrow)", using "today",
    "tomorrow", "in N days" by station-local day. On a P or A day it says
    "Closest point (perigee) today at 1:00 AM" (or farthest / apogee).
- Works at every zoom level, from 15 px/hour to a week per screen.

## Non-goals

- No other distance indicator on the chart (no distance line, ring, or tinted
  row; the owner tried and rejected these). Size, P/A and crown only.
- No moon data in the API, firmware or the status card.
- No keyboard way to open the details card in this change (screen readers get
  an `aria-label` per moon, below).
- No moonrise/moonset times.
- No change to tide data, zoom, pan, or date-jump behavior. The one tide-chart
  change is the tooltip flip rule under Interaction.

## Anti-goals

- The moon row must not make dragging or zooming less smooth: no per-frame
  React renders or Highcharts redraws.
- Moons must never overlap the tide curve.
- Wrong astronomy. Phase times must match published tables within ±5 minutes,
  apogee times within ±15 minutes, perigee times within ±35 minutes (the
  accuracy of Meeus ch. 50 alone; this only affects the minute shown and, rarely,
  which day gets the "P"), and distances within ±300 km. *(My call: no
  numerical refinement of apsis times.)*

## Constraints

- Static export, client-only (no server), as for the rest of `web/`.
- Times shown in the station's local zone using the existing `offsetAt` lookup
  and day keys (`dayKeyAt`, `stationNoonOf`, ADR 0011 / 0040).
- The chart is a Highcharts strip moved by a CSS transform, stretched with
  `scaleX` during a zoom gesture and redrawn once at the settle (ADR 0042,
  0043).
- `DRAG_THRESHOLD_PX = 5` in `panController` separates a tap from a drag.

## Approaches considered

### Where the moon data comes from (my call)

1. **Our own small astronomy module in `web/src/utils/moon.ts` (chosen).**
   About 200 lines implementing Meeus, *Astronomical Algorithms*: phase instants
   (ch. 49), perigee/apogee instants and distances (ch. 50), geocentric distance
   at any instant (ch. 47, main periodic terms), and illuminated fraction
   (ch. 48). No dependency, a few KB, deterministic and unit-testable against
   published tables.
2. `astronomy-engine` npm package: accurate and well tested, but adds a large
   bundle for four functions.
3. `suncalc`: tiny, but its moon distance uses only one periodic term, so
   perigee and apogee can be off by about a day. It also has no search for
   phase or apsis instants.
4. A backend field: needs a schema change and a backend deploy for something
   that never changes per station. The client computes it equally well.

### How the row is drawn (my call)

1. **A React SVG layer inside the strip, above the Highcharts plot (chosen).**
   Positioned in strip pixels like the existing error-day labels, so it moves
   with the strip's transform for free. It re-renders only when the window,
   scale or station changes, which are the same moments Highcharts redraws.
   React handles hover and tap, and the details card is a React element, so
   none of this goes through the Highcharts tooltip.
2. Highcharts renderer or plot-line labels with `useHTML`: ties the moons to
   Highcharts' redraw cycle and its shared tooltip, which already has custom
   hover rules. Harder to test.
3. An overlay outside the strip, repositioned every frame: per-frame updates
   are what ADR 0042 avoids.

During a zoom gesture the strip's `scaleX` stretch also stretches the moons
into ovals until the settle redraw. That is the same accepted trade-off as the
axis text (ADR 0043).

## Design

### Layout

- The moon row is a 44 px band at the top of the chart. `PLOT_MARGIN.top` goes
  from 16 to 60 (44 + the old 16), and `CHART_HEIGHT` from 300 to 344, so the
  plot area keeps its height. `plotYFor` and `YAxisOverlay` follow
  `PLOT_MARGIN` automatically. The Now label stays at the top of the plot area,
  below the row.
- Row background `#F7F9FC` with a 1 px `#E3E8EF` line under it. It spans the
  whole strip, including unloaded days: the moon is computed, not fetched.
- Moon center: day's noon x, 26 px from the chart top. At week zoom on narrow
  phones a short label may crowd the next moon. The builder may drop a label
  that would overlap the next moon's hit area. Crown base at the top of
  the moon, about `max(11, 1.25 r)` px wide.
- Colors (from the mockup): dark side `#3E4A5B`, lit side `#FFF3C4`, outline
  `#8A96A6`, crown `#F2B705` with `#9A6B00` outline, labels `#455A64`
  (gold `#9A6B00` on king days), 12 px (10 px short form).

### Drawing a moon

- A circle for the dark side, and a lit path made of the outer semicircle on
  the lit side plus an elliptical terminator with x-radius `r·|2f − 1|`
  (f = illuminated fraction), bulging toward the lit side for a crescent and
  away for a gibbous moon.
- Northern hemisphere: waxing is lit on the right. **Southern-hemisphere
  stations (latitude < 0) are mirrored** (waxing lit on the left). `TideChart`
  gets only the station id today, so pass the station latitude down as a new
  prop (from `page.tsx` through `TideInfo`).

### Astronomy module (`utils/moon.ts`)

Pure functions, times in UTC ms:

- `moonDistanceKm(t)` and `moonIllumination(t)` → `{ fraction, phase }`, where
  phase runs 0..1 (0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter).
- `moonPhaseEvents(start, end)` → principal phases in range,
  `{ t, kind: 'new' | 'first' | 'full' | 'last', distanceKm }`.
- `moonApsisEvents(start, end)` → `{ t, kind: 'perigee' | 'apogee', distanceKm }`.
- `nextApsis(t)` → the first perigee or apogee after `t` (for the trend line).
- `isKingTide(phaseEvent)` → new or full and `distanceKm < 361_000`.

Results are memoized and recomputed with the window, scale, station, and the
tide-cache version (the station offsets can change as data loads), never per
frame. Phase and apsis events come from the Meeus closed-form series (ch. 49,
ch. 50); the builder picks how to enumerate events in a range.

### Per-day model

For each station-local day in the rendered window, `moonDay(dayKey, offsetAt)`
returns: the noon instant (x position), the reference instant (see Goals),
illumination and distance at the reference instant, the radius, the principal
phase event in the day (if any), the apsis event in the day (if any), and the
king-tide flag. A day can hold at most one principal phase and one apsis
event. Phases are about 7.4 days apart and apsides about 14 days apart.

### Interaction

- **Mouse:** hovering a moon's hit area (about 36 px wide, the row's full
  height) opens its card, and leaving closes it.
- **Touch / pen:** a pointer down and up on a moon within `DRAG_THRESHOLD_PX`
  opens its card, and tapping the same moon again closes it. Tapping elsewhere
  in the chart, starting a drag, starting a zoom, the date jump, Now, or a
  station change also closes it. A drag that starts on a moon still pans the
  chart and does not open a card.
- The Highcharts tide tooltip is not shown while the pointer is in the moon
  row. The plot starts below the row, so this should already hold. The builder
  confirms it.
- **The tide tooltip stays out of the moon row.** The tooltip positioner flips
  the label below the point when "above" would cross the plot top (`plotTop`),
  not the chart top. Without this, high-tide tooltips would cover the moons.
  *(My call, from the builder check. If an existing positioner test then fails,
  ask the owner before changing it.)*
- **The card also closes** on any other view movement: horizontal wheel or
  shift+wheel pan, arrow keys, Home, and +/- key zoom. It never drifts away
  from its moon.
- **Card placement:** in the viewport (not the strip), just below the moon row,
  horizontally centered on the moon and clamped inside the visible viewport
  with 4 px padding (same rule as the tide tooltip). Width about 260 px. It
  uses the tide tooltip's style (white, 1 px `#bbb` border, 6 px radius, soft
  shadow, 12 px text).
- **Accessibility:** each moon has `role="img"` and an `aria-label` such as
  "Full moon, Wed Dec 23, 6:28 PM, king tide, 356,800 km, getting closer"
  (the distance and % lit at the reference instant, same as the card). The
  card is `aria-hidden` (its content is in the label).

### Decision record

Add ADR 0045: "The tide chart shows a daily moon row computed in the browser".
It records the client-side Meeus module over a library or a backend field, the
React SVG layer in the strip, size-only distance, and the king-tide rule.

## Tests

- `moon.ts` against published values (USNO / NASA phase tables, and Meeus's
  perigee/apogee examples), within ±5 minutes for event times and ±300 km for
  distances. Use at least the 2026-12-24 full moon, the 2026-12-24 perigee, the
  2026-12-11 apogee, a new moon, and a quarter. Take the expected times from
  the published tables, not from this doc or the mockup. Check illumination at a known
  instant, and that `isKingTide` is true for 2026-12-24 and false for the
  2026-12-09 new moon.
- `moonDay`: a phase or apsis lands on the right station-local day across a
  midnight boundary and on a DST day.
- Radius mapping: clamped at both ends, linear in between.
- Moon row component: one moon per day, the label and short label, P/A tags,
  the crown only on king days, mirrored for a southern station, and the
  `aria-label` text.
- Details card: the title (event day vs ordinary day), % lit and distance taken
  at the reference instant, the king line
  only on king days, the gauge marker position, and the trend text
  (today / tomorrow / in N days, P/A day wording).
- Interaction: hover opens and leaving closes; a tap opens; a drag that starts
  on a moon pans and does not open; a drag or zoom start closes an open card.
- Existing `TideChart` and `tideChartOptions` tests updated only for the new
  `CHART_HEIGHT` / `PLOT_MARGIN` values. Any other change to an existing test
  needs the owner's OK first.

## Left to the builder

- Exact SVG paths for the crown and tags (match the mockup).
- Component split (for example `MoonRow.tsx`, `MoonDetails.tsx`) and file layout.
- How many Meeus periodic terms are needed to meet the accuracy targets above.
