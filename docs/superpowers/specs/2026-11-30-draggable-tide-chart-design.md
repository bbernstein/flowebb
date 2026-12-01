# Draggable, fixed-scale tide chart (design)

**Status:** approved by owner 2026-11-30; implemented on branch web/draggable-tide-chart
**Date:** 2026-11-30
**Platform:** web only (no schema, backend, or infra change)
**Follow-ups:** #32 (zoom), #33 (date jump)

## Why

On a phone, `web/src/components/TideChart.tsx` squeezes a fixed 48-hour
window (noon yesterday to noon tomorrow) into ~375 px, so peaks are cramped
and hard to read. What a phone user actually wants is the previous high/low
through the next one or two. On a wide screen the 48-hour view is fine.

The owner also wants to browse tides beyond the current window: drag the chart
to look at past or future tides, flick to glide quickly through the rest of
the week and into future months, and tap a button to get back to "now".

## Goals

- **Constant scale.** The chart uses the same pixels-per-hour on every screen
  (default **15 px/hour**, owner's choice). On a 375 px phone the chart gets
  ~300 px after page and card padding (the y-axis is overlaid, not a separate
  column), so it shows ~20 hours: the previous peak through the next two
  (peaks are ~6.2 hours apart). A 1200 px desktop shows ~3 days.
- **Centered on now.** On load the current time sits in the horizontal center
  of the plot area.
- **Momentum drag.** Mouse drag or one-finger horizontal swipe pans the chart.
  Releasing with speed keeps it gliding and decelerating smoothly (like native
  scrolling). **Repeated flicks accelerate** (owner's choice): one flick feels
  native (~1–2 days), but quick successive flicks in the same direction build
  speed, so a few flicks reach weeks ahead.
- **Back to now.** A button re-centers the chart on the current time with a
  short eased animation.
- **Infinite scroll.** Data starts with today ±1 station-day and more days are
  fetched in the background as the user nears either edge, so the user rarely
  sees an unloaded gap.
- **Smooth on mid-range phones.** No chart redraw happens during a drag or
  glide frame. Redraws happen only when new data arrives or the rendered window
  shifts, and must not cause a visible jump.

## Non-goals

- Zoom (pinch / ctrl+scroll) — issue #32.
- Date picker / jump to date — issue #33.
- Replacing Highcharts with a custom canvas chart (approach C). The owner wants
  to try A on real devices first and decide later.
- Any change to `backend/graph/schema.graphql` or the backend. The existing
  `tides(stationId, startDateTime, endDateTime)` query already accepts any
  range up to 30 days, and the backend caches per station-day (ADR 0009).
- Changing the "Current Tide Status" card (water level, tide type) beyond
  keeping it working.

## Anti-goals (would be a failure even if it technically works)

- Dragging the chart on a phone prevents scrolling the page vertically.
- The chart stutters or redraws on every drag frame.
- The whole tide card flashes to a spinner whenever another chunk of days
  loads.
- The view visibly jumps when new data arrives or the rendered window moves.
- Labels are wrong across DST changes (must keep ADR 0040 behavior).

## Approaches

| | Approach | Trade-off |
|---|---|---|
| **A (picked)** | Render a Highcharts chart wider than the screen (15 px/hour × rendered hours) inside a clipped viewport. Drag and momentum move it with a CSS `transform: translate3d(...)`; Highcharts does not redraw while moving. The y-axis labels are pinned (overlaid) on the left. | Smooth (GPU transform only). Keeps markers, tooltips, DST-correct labels. Y-axis range must be fixed across the rendered window (cannot auto-rescale as you drag). |
| B | Screen-sized Highcharts chart; call `xAxis.setExtremes` on each drag frame. | Simplest layout, y-axis naturally pinned, could auto-rescale, but redraws the whole SVG ~60×/s; likely to stutter on mid-range phones. |
| C | Custom canvas chart, drop Highcharts for this view. | Smoothest and fully controllable, but rebuilds tooltips, markers, labels, DST handling; reverses ADR 0012. Biggest project; deferred until A is tried on devices. |

The owner picked **A** and will evaluate smoothness on a phone; a move to C
would be a separate later project.

## Design

### Layout

```
┌ TideInfo card ─────────────────────────────────────────┐
│ Current Tide Status …                                  │
│ ┌──────────────── viewport (overflow: hidden) ────────┐│
│ │8 ft┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄◄─ strip (translateX) ─►┄┄┄┄┄┄┄┄┄┄┄││
│ │6   ╲     ╱╲            │now            ╱╲             ││
│ │4    ╲  ╱    ╲          │             ╱    ╲           ││
│ │2     ╲╱      ╲         │           ╱                  ││
│ │0 ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄││
│ │  9 AM  1 PM  5 PM  9 PM │ 1 AM  5 AM                   ││
│ │          Tue Dec 1 │ Wed Dec 2                         ││
│ └─────────────────────────────────────────────────────┘│
│                                       [ ⟲ Now ]        │
└────────────────────────────────────────────────────────┘
```

- **Viewport:** a `Box` with `overflow: hidden`, full card width, fixed
  height (300 px, as today).
- **Strip:** the Highcharts chart with explicit `chart.width` =
  `renderedHours × PX_PER_HOUR` and explicit `chart.margin`s, so the plot
  area's top and height are known and constant. `reflow` off; `animation` off
  for redraws. Horizontal position set via `transform: translate3d(x, 0, 0)`
  on a wrapper, with `will-change: transform`.
- **Pinned y-axis, overlaid (owner's choice):** the y tick labels (and a
  compact unit, e.g. "ft" on the top label instead of a rotated axis title)
  are drawn **over the left edge of the viewport**, not in a separate column,
  so the chart keeps the full card width. They sit on a small translucent
  background so the tide line stays readable underneath, are
  `pointer-events: none` so drags pass through, and are aligned to the strip's
  plot-area top and height. The strip draws horizontal gridlines across its
  full width; its own y-axis labels are hidden. How to draw the overlay
  (HTML/SVG, or a tiny Highcharts chart with only a y-axis) is the builder's
  call; labels must line up exactly with the gridlines.
- **Now button:** MUI button (icon + "Now") below or overlaid on the
  bottom-right of the viewport. Shown only when the current time is more than
  ~1 hour from the viewport center (my call: hide it when it would do
  nothing). Clicking animates the offset back to center over ~400 ms with an
  ease-out curve. When now is more than ~1 day away, it first jumps (no
  animation) to ~6 hours from now on the same side, then animates the rest,
  so it never has to render the days in between (my call).

### Coordinates

- One continuous coordinate: `centerTime` (ms since epoch), the instant shown at
  the viewport's horizontal center. Pixel offset of the strip =
  `(stripStartTime - centerTime) / MS_PER_HOUR × PX_PER_HOUR + viewportWidth / 2`.
- `PX_PER_HOUR = 15` is a named constant (zoom, #32, will later make it state).
- `centerTime` lives in a ref during drag/glide (updated per animation frame,
  applied directly to the wrapper's style, no React re-render per frame), and
  is synced to React state only when movement stops (so React-driven things like
  the Now button visibility and data prefetch can react).

### Following "now"

- On load and after the Now button, the chart is **following**: as the
  per-minute clock (ADR 0023) ticks, `centerTime` tracks the current time, so
  the now line stays centered.
- Any drag ends following. The now line keeps moving each minute; the view
  does not.
- Station change resets to following and clears the day cache.

### Drag and momentum

- Pointer Events on the viewport (`pointerdown/move/up/cancel`, with
  `setPointerCapture`), covering mouse, pen, and touch with one code path.
- CSS `touch-action: pan-y pinch-zoom` on the viewport: the browser keeps
  vertical swipes for page scroll and two-finger pinch for page zoom
  (accessibility), and horizontal swipes come to us. This is required by the
  "don't trap page scroll" anti-goal.
- Cursor `grab` / `grabbing` on desktop.
- During drag: `centerTime -= dx / PX_PER_HOUR × MS_PER_HOUR`. Track recent
  pointer samples (last ~100 ms) to estimate release velocity.
- On release: if speed exceeds a small threshold, start a glide driven by
  `requestAnimationFrame`, with exponential friction (velocity × decay per
  frame, frame-rate independent using elapsed time), stopping below a minimum
  speed. A new `pointerdown` stops a glide immediately.
- **Accelerating flicks (owner's choice).** If a flick is released while the
  previous glide is still moving in the same direction (or within ~300 ms of
  it stopping), the new velocity is the release velocity plus the remaining
  glide velocity times a boost factor (starting point ~1.5×). A flick in the
  opposite direction, or a pause, resets to native speed. A single flick from
  rest is capped at a native-feeling speed (starting point 2 px/ms, a glide of
  ~620 px, about 1.7 days at 15 px/hour). Chained velocity is capped (starting
  point 25 px/ms, a glide of ~3 weeks) so a long chain stays controllable.
- Physics lives in a small pure module (e.g. `web/src/utils/momentum.ts`):
  velocity estimate from samples, and a `step(state, dtMs)` function. Tuning
  constants are named and exported so they're easy to adjust after device
  testing.
- Bounds: `centerTime` is clamped to [now − 1 year, now + 1 year] (my call:
  keeps requests sane; easy to widen). Hitting a bound stops the glide.
- **Trackpad / mouse wheel (my call):** horizontal wheel deltas (`deltaX`,
  and `shiftKey` + vertical wheel) pan the chart directly (the OS already
  supplies momentum, so no glide physics), and `preventDefault` on those
  events so a two-finger horizontal swipe doesn't trigger browser
  back/forward. Purely vertical wheel events without shift are left alone, so
  the page still scrolls. `ctrlKey`/`metaKey` wheel events are left alone,
  reserved for zoom (#32).
- **Highcharts' own touch handling** must not fight the drag: no
  `chart.panning`, no zooming, and tooltip `followTouchMove: false` (builder
  verifies that Highcharts doesn't call `preventDefault` on horizontal
  touch moves).
- Keyboard (my call, cheap accessibility): the viewport is focusable;
  Left/Right pan by ~3 hours with a short animation; Home returns to now.

### Tooltips while dragging

- Desktop hover tooltips and the existing "snap to nearest extreme" crosshair
  behavior stay as they are when not dragging.
- When a drag starts (pointer moved beyond a few px), hide the tooltip and
  custom crosshair and suppress them until the pointer is released.
- A tap (pointerdown + up without moving past the threshold) on touch lets
  Highcharts show the tooltip for that point as it does today.

### Data: per-day cache, separate from the status card

Today `TideContext.fetchTideData` replaces `tideData` wholesale, and
`TideInfo` renders a spinner whenever Apollo `loading` is true. Infinite
scroll must not do either.

- **Status stays in `TideContext`.** `TideInfo`'s initial fetch (today ±1
  station day via `getStationDayBounds`) still populates `tideData` for the
  status card. The six-hour status refresh (ADR 0023) keeps running, so
  "Current" stays fresh in long-open tabs. Where that timer lives (it's in
  `TideChart` today) is the builder's call; it may move to `TideInfo`.
- **Chart data lives in a new hook**, e.g. `useTideDays(stationId)`, holding a
  map from station-local day key (`YYYY-MM-DD`) → `{ predictions, extremes }`
  plus per-day status (`loading | loaded | error`). It is seeded from the
  initial `tideData` (split into days by each point's `localTime`), so the
  first paint needs no extra request. The initial window is noon-to-noon, so
  the seeded first and last days are partial. Mark only complete days as
  `loaded`. Partial days keep their points for display but count as missing,
  so `ensureRange` fetches them in full.
- Chunk responses overlap at the edges (the backend filters both ends
  inclusively). Merge by timestamp so no point is duplicated.
- **Fetching:** `ensureRange(startTime, endTime)` finds missing days in the
  range and fetches them in contiguous chunks of up to 7 station-days per
  request (well under the 30-day backend cap) using the Apollo client directly
  (`client.query` with the existing `TIDE_QUERY`), not the shared `useQuery`
  that drives `TideInfo`'s spinner. Duplicate in-flight requests for the same
  days are not issued.
- **Prefetch rule:** after each movement update (throttled, e.g. at most every
  200 ms, and at movement stop), call `ensureRange` for
  `centerTime ± (viewport span + 2 days)`. During a glide, the momentum module
  can **predict where the glide will stop** (with exponential decay the total
  remaining distance is known). Prefetch around the predicted stop first, and
  don't fetch days the glide is only flying past. This keeps fast
  multi-flick glides from firing a request per week crossed, which would load
  NOAA and the Lambda.
- **Day bounds** use the same station-local logic as `getStationDayBounds`
  and the offset lookup from ADR 0040 (`buildOffsetLookup`), so DST days are
  handled. API request strings stay `YYYY-MM-DDTHH:mm:ss`, station-local, no
  zone.
- **Errors:** a failed chunk marks its days `error`; those days render as an
  empty region with a small "Couldn't load tides" note, and are retried the
  next time `ensureRange` covers them (with a short minimum delay so a glide
  across a dead region doesn't hammer the API).
- **Unloaded days** render as an empty region (optionally a faint skeleton
  line); never a spinner over the whole chart.
- **Memory:** 6-minute predictions are ~240 points/day; a year is ~90k
  points of small objects. Acceptable; no eviction in this iteration
  (builder may add a simple cap if it's trivial).

### Rendered window (keeps the SVG a sane size)

At 15 px/hour a month is ~11,000 px wide. A single SVG/GPU layer that wide is
risky (memory, Safari layer limits, slow redraws). So the strip renders only a
**window** of days around the viewport, not everything loaded:

- Rendered window = `centerTime` ± 3.5 days (7 days ≈ 2,500 px at 15
  px/hour), aligned to station-local day boundaries. Builder may widen it
  (e.g. ± 7 days) if fast glides re-window too often.
- When movement stops (or, during a long glide, when the viewport comes within
  one viewport width of a rendered edge), re-center the window: recompute
  `stripStartTime`, update the series data, redraw once, and set the
  transform from the same `centerTime`. Because the offset is computed from
  `centerTime`, the content under the viewport does not move.
- Re-window during a glide is the one redraw that happens mid-movement. With
  accelerating flicks it is a normal case, not an edge case. It must not reset
  or stall the glide. A fast glide over unloaded days shows empty regions
  (with a faint baseline/skeleton) until the data arrives, which is
  acceptable. If testing shows a hitch, the builder may widen the window.
- When new days load inside the rendered window, redraw once (same
  no-jump rule).

### Y-axis range

- Fixed range shared by the strip and the pinned axis: min and max of all
  loaded heights for this station, padded and rounded outward to whole feet
  (or 0.5 ft for small-range stations).
- Expands only. When a newly loaded day exceeds the range, it grows and the
  strip redraws once. It never shrinks while the station is selected, so the
  axis doesn't wobble while dragging.
- Pure helper with unit tests (e.g. `computeYRange(prev, heights)`).

### Axis labels and day context

- Time labels keep using `formatStationTime` with the per-point offset lookup
  (ADR 0040).
- Tick interval every 6 hours (90 px at 15 px/hour; 4 hours would be only
  60 px, too tight for labels like "12 PM"). Whether to place
  ticks on station-local hours via a `tickPositioner` (fixes the UTC-aligned
  tick note in ADR 0040) is the builder's call; nice to have, not required.
- **Day boundaries:** a subtle vertical plot line at each station-local
  midnight with a short date label ("Tue Dec 1"), so a user dragging through
  days always knows which day they're looking at. This is needed now that the
  view can be anywhere in time.
- The "Current Time" red plot line stays and moves each minute.
- Chart title "Tide Predictions" stays (it's fine to drop it if vertical space
  is tight on phones; builder's call).

## Constraints

- Next.js static export: everything client-side; no API routes.
- No schema-based codegen: only query fields that exist in
  `backend/graph/schema.graphql` (the existing `TIDE_QUERY` is enough).
- Every time shown in station-local time (ADR 0011), DST-correct per ADR 0040.
- Highcharts accessibility module stays disabled (ADR 0012); do not add new
  accessibility regressions (keyboard panning is an improvement).
- Unit tests for new code (`npm test`); `npm run lint` clean;
  `npm run build` passes (new modules/imports). The existing
  `TideChart.test.tsx` mocks `highcharts-react-official` and inspects options;
  the owner pre-approved restructuring that file: its Apollo/context mock and
  setup may change, and the refresh-timer test may move to wherever the timer
  lives, but **every existing DST label/tooltip and refresh-window assertion
  must be kept** (same inputs, same expected outputs). The PR lists which test
  moved where. Any other existing test that fails still needs the owner's OK
  before it is changed.

## Testing

- **Pure modules, unit-tested:** time↔pixel mapping; momentum velocity
  estimate and step/decay; clamp to bounds; missing-day/chunk planning
  (`ensureRange` planning, DST days included); splitting a `TideData`
  response into station-local days; y-range expansion; rendered-window
  computation.
- **Hook tests:** `useTideDays` seeding, de-duplicated fetches, error and
  retry, station change clears cache (mock Apollo client).
- **Component tests:** chart options (width, fixed y-range, day plot lines,
  now line); pointer drag updates the transform; accelerating flick chain
  (pure physics test); horizontal wheel pans and calls `preventDefault`,
  vertical/ctrl wheel does not; Now button appears after a drag and
  re-centers; keyboard Left/Right/Home; incremental loading and the six-hour
  status refresh do not unmount the chart or render the `TideInfo` spinner.
- **Manual on devices (owner):** run `npm run dev -- -H 0.0.0.0` and open the
  LAN URL on a phone; check drag feel, glide, vertical page scroll over the
  chart, and re-window hitches. Tuning constants live in one place for this.

## Docs

- New ADR in `docs/decisions/` (next number, 0042): fixed px/hour scale,
  sliding strip with pinned y-axis, per-day client cache separate from status,
  rendered window. Note that it amends ADR 0023 (the six-hour refetch now only
  refreshes the status card; the chart no longer has one fixed window).
- Update `web/CLAUDE.md` key decisions list with the new ADR.

## Left to the builder

- Exact component split (e.g. `TideChart` container + `TideStrip` +
  `YAxisOverlay` + `NowButton`), hook and util file names.
- How the y-axis overlay is drawn, as long as it aligns with gridlines.
- Momentum tuning constants (starting points: decay ~0.95 per 16 ms,
  stop below ~0.02 px/ms, velocity window ~100 ms, flick boost ~1.5×,
  single-flick cap ~2 px/ms, chained cap ~25 px/ms); owner will tune on device.
- Whether to use a station-local `tickPositioner`.
- Whether to keep the chart title.

## Owner decisions

- Approach A (sliding Highcharts strip); C may follow after device testing.
- Momentum drag first; zoom (#32) and date jump (#33) later.
- Accelerating flicks.
- 15 px/hour with the y-axis overlaid inside the chart.
- `TideChart.test.tsx` may be restructured, keeping all assertions.

## Calls made by Claude (owner may override)

- Now button hidden when now is within ~1 hour of center.
- ±1 year pan bounds.
- 7-day fetch chunks; ±3.5-day rendered window.
- Y-axis range expands only, never shrinks, per station.
- Day-boundary lines with date labels.
- Keyboard panning.
- Horizontal trackpad/shift+wheel pans; ctrl/meta+wheel reserved for zoom.
- "Now" from far away jumps, then animates the last ~6 hours.
- 6-hour axis ticks.
- Glide-aware prefetch (fetch around the predicted stop, skip days flown past).
