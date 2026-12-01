# Tide chart zoom (design)

**Status:** approved by owner 2026-12-01
**Date:** 2026-12-01
**Issue:** #32
**Platform:** web only (no schema, backend, or infra change)
**Builds on:** [draggable tide chart design](2026-11-30-draggable-tide-chart-design.md), ADR 0042

## Why

The chart now has a constant scale of 15 px/hour (`PX_PER_HOUR` in
`web/src/utils/chartScale.ts`). That shows ~20 hours on a phone and ~3 days
on a desktop. Dragging is fine for looking a day or two ahead, but scanning a
week or more takes many drags. Zoom lets the user change the scale so a whole
week fits on one screen, then zoom back in to read details.

## Goals

- **Pinch to zoom on touch screens.** A two-finger pinch over the chart
  changes the chart's hours-per-screen. It does not zoom the page.
- **Desktop zoom.** Ctrl/cmd + scroll wheel, and trackpad pinch, zoom the
  chart.
- **Anchored.** The time under the fingers (pinch midpoint) or the cursor
  stays put on screen while zooming.
- **Range.** From the default scale (15 px/hour, also the most zoomed-in) out
  to a whole week across the viewport.
- **Data keeps up.** Infinite-scroll loading works at every zoom level and
  loads enough days to fill a zoomed-out view.
- **Smooth.** No Highcharts redraw during a pinch frame (same rule as the
  drag).

## Non-goals

- Date jump (#33).
- Zoom buttons (owner chose gesture-only, option "b").
- Zooming in past the default 15 px/hour.
- Vertical (height) zoom; the y-axis range rules of ADR 0042 are unchanged.
- Double-tap to zoom.
- The custom canvas chart (approach C of the drag design).

## Anti-goals

- The chart stutters or redraws on every pinch/wheel frame.
- The anchor drifts: the time under the fingers/cursor moves noticeably during
  a zoom.
- Vertical page scrolling over the chart breaks (one-finger vertical swipe must
  still scroll the page).
- Axis labels overlap or become unreadable when zoomed out.
- The whole tide card flashes to a spinner, or the view jumps, when a zoom ends
  and more days load.
- Labels wrong across DST (ADR 0040 behavior must hold at every zoom).

## Approaches (how the gesture is rendered)

| | Approach | Trade-off |
|---|---|---|
| **1 (picked)** | **Stretch, then redraw.** During the gesture, the strip wrapper gets a CSS `scaleX` (plus the existing `translate3d`), so the browser stretches/squeezes the already drawn chart on the GPU. When the gesture ends, the scale becomes the new px/hour and Highcharts redraws once at the new width. | Smooth on any phone. Text and line widths look stretched/squeezed for the moment of the gesture, then snap crisp. A blank edge may show briefly if the zoom-out reveals time outside the rendered window; it fills at the redraw. |
| 2 | Live redraw, throttled (~10/s). | Labels stay crisp, but this is the per-frame redraw the drag design ruled out because it stutters on mid-range phones. |
| 3 | Stretch plus checkpoint redraws once the stretch passes ~1.5×. | Less distortion on big pinches, but mid-gesture redraws may hitch, and more state. Easy to add later if 1 looks bad on a phone. |

Owner picked **1**.

## Design

### Scale becomes state

- `PX_PER_HOUR = 15` stays as the **default and maximum** scale
  (`DEFAULT_PX_PER_HOUR`/`MAX_PX_PER_HOUR`, builder's naming).
- The current scale `pxPerHour` is state owned by the chart (e.g. alongside the
  pan controller). `msToPx`, `pxToMs`, `stripTranslateX`, `renderWindowFor`,
  `needsRewindow`, and the chart width in `tideChartOptions` take the scale as
  a parameter instead of reading the constant.
- **Minimum scale:** `max(viewportWidth / (7 × 24), tiny floor)` capped so it
  is never above the default. On a ~300 px phone chart that is ~1.8 px/hour;
  on a 1200 px desktop ~7.1 px/hour. A screen wider than 2,520 px already shows
  a week at 15 px/hour and simply can't zoom out. (My call: "whole week" is
  per screen, not a fixed px/hour, so every screen gets the same zoom-out
  span.) When the viewport resizes, the scale is re-clamped.
- **Not persisted** (my call): a reload starts at the default scale, centered
  on now, as today. Easy to add with `storage.ts` later.

### Anchored zoom math (pure, unit-tested)

Given the anchor's x position in the viewport (`anchorX`, px from the viewport
left), the current `centerTime`, and old/new scales:

```
anchorTime = centerTime + (anchorX - viewportWidth/2) / oldScale × MS_PER_HOUR
newCenter  = anchorTime - (anchorX - viewportWidth/2) / newScale × MS_PER_HOUR
```

`newCenter` is then clamped to the existing ±365-day pan bounds. A pure helper
(e.g. `zoomAround(center, anchorX, viewportWidth, oldScale, newScale)`) plus
`clampScale(scale, viewportWidth)` live in `chartScale.ts` or a new
`chartZoom.ts`.

### During the gesture (visual only)

- The strip was last drawn at `renderedScale`. While zooming, the wrapper's
  transform becomes `translate3d(x, 0, 0) scaleX(s)` with
  `transform-origin: 0 0` and `s = liveScale / renderedScale`, where `x` is
  computed from `centerTime` and `liveScale` so the anchor stays put. Still one
  style write per frame, no React render, no Highcharts redraw.
- The pinned y-axis overlay is unaffected (zoom is horizontal only).
- HTML overlays inside the strip (day error/unloaded notes, day captions)
  stretch with it during the gesture; fine.
- Tooltip and custom crosshair are hidden during the gesture (same as drag)
  and stay suppressed until all pointers lift.

### When the gesture ends

- `renderedScale = liveScale`; recompute the rendered window for the new scale
  (`renderWindowFor` already sizes itself from the viewport in ms, which grows
  as the scale shrinks), redraw Highcharts once at the new width, reset the
  transform to plain `translate3d` from the same `centerTime`. No visible jump
  (same no-jump rule as re-windowing).
- Prefetch with the existing rule (`centerTime ± (viewport span + 2 days)`),
  now in ms at the new scale. At week view on a phone that is ~±5.5 days, two
  7-day chunks at most. Days already loaded are not refetched.
- Mid-gesture prefetch (my call): also call `ensureRange` (throttled, as for
  drags) during the gesture for the live visible span, so data is usually
  there by the time the user lifts their fingers.
- **No redraw mid-gesture** (my call): data that arrives during a zoom
  gesture, and any re-window, are held back and applied in the single redraw
  at gesture end. (Drags keep today's behavior.)

### Touch: pinch on the chart

- `touch-action` on the viewport changes from `pan-y pinch-zoom` to `pan-y`.
  One-finger vertical swipes still scroll the page; one-finger horizontal
  drags still pan the chart; two-finger gestures over the chart come to us.
  Page pinch-zoom still works anywhere outside the chart (owner's choice "b").
- Track up to two active touch pointers. When a second finger lands:
  cancel any one-finger drag or glide (no momentum from it), and start a
  pinch with the start distance and midpoint.
- Each move: `liveScale = clampScale(startScale × dist / startDist)`; the
  anchor is the current midpoint, so moving both fingers together also pans
  (like a map). Distance is Euclidean between the two fingers (my call; feels
  like any map). Ignore pinches whose start distance is under ~20 px.
- When either finger lifts, the zoom ends (redraw as above). The remaining
  finger does not start a new drag until it lifts and presses again (my call;
  avoids a jump). No momentum after a pinch.
- **iOS Safari safeguards, built in from the start** (my call: a phone can't
  be tested before merge, and merging deploys). `touch-action: pan-y` alone
  may not stop Safari's page pinch over the element, so the viewport also
  calls `preventDefault` on `gesturestart`/`gesturechange` (WebKit) and on
  two-touch `touchmove` (non-passive listener), with unit tests. One-finger
  `touchmove` is never prevented, so vertical page scroll is untouched. A
  one-finger vertical scroll that becomes a two-finger pinch may already be
  claimed by the browser (`pointercancel`); then the pinch simply doesn't
  start, which is acceptable.

### Desktop: ctrl/cmd + wheel and trackpad pinch

- A wheel event with `ctrlKey` or `metaKey` over the chart zooms, anchored at
  the cursor, and calls `preventDefault` (so the browser does not zoom the
  page). Chrome, Edge and Firefox deliver trackpad pinch the same way
  (`ctrlKey` + `deltaY`), so one path covers both.
- Factor per event: `exp(-deltaY × k)` (deltaY normalized for line/page modes
  as today), with `k` tuned so one mouse-wheel notch (~100 px) is about 1.2×
  and trackpad pinch feels proportional. Named constant.
- Desktop Safari sends trackpad pinch as `gesturestart/gesturechange/
  gestureend` with `e.scale` instead of ctrl+wheel; handle those
  (`preventDefault`, anchor at `e.clientX`).
- Wheel zoom ends after the existing ~150 ms settle delay
  (`WHEEL_SETTLE_MS`), then redraws once.
- Plain horizontal / shift wheel panning is unchanged.

### Keyboard (my call)

With the viewport focused, `+`/`=` zooms in and `-` zooms out by ~1.5×,
anchored at the center, with a short animation, then one redraw. Cheap
accessibility, since there are no buttons. Existing Left/Right/Home unchanged.

### Panning at any zoom

- Drag: pixels convert to time at the current scale, so a drag still follows
  the finger exactly.
- Momentum: velocities and caps stay in **px/ms** (unchanged constants), so a
  flick feels the same on screen and covers more time when zoomed out (my call;
  this is what makes week view fast to scan). The glide prediction and
  prefetch use the current scale.
- Arrow keys (my call): pan by a fixed fraction of the viewport instead of a
  fixed 3 hours, so they stay useful when zoomed out. At the default scale on a
  phone, 3 hours is ~15% of the viewport; use that fraction (builder may keep
  3 hours at default and scale it).
- Wheel pan (horizontal/shift) converts px at the current scale.

### Following "now" and the Now button

- A zoom anchored anywhere other than the center moves `centerTime`, which
  ends following, the same as a drag. A zoom whose center stays within the
  "show Now button" threshold keeps following (builder's call on the exact
  rule; the simple rule is "any zoom ends following unless the anchor is now").
- The Now button recenters at the **current** zoom; it does not reset the
  zoom. The "far away, jump then animate" rule uses the current scale.
- The Now-button visibility threshold (now more than 1 hour from center)
  becomes a pixel threshold (my call: ~15 px, i.e. 1 hour at default), so it
  does not flicker on/off at week view where an hour is ~2 px.
- Station change resets to following **and** to the default scale (my call).

### Axis labels at each zoom

- Choose the x tick interval from the scale so ticks are at least ~80 px
  apart: 6 h at ≥ 13.3 px/hour (default 15 → 90 px), 12 h at ≥ 6.7 px/hour,
  otherwise no hour ticks (day captions only). Pure helper
  `tickIntervalFor(pxPerHour)`, unit-tested. Labels keep `formatStationTime`
  with the per-point offset (ADR 0040).
- Day-boundary lines and date captions ("Tue Dec 1") stay at every zoom. At
  week view a day is ~43 px on a phone, too narrow for "Tue Dec 1"; switch
  to a shorter caption (e.g. "Tue 1") below a width threshold (builder picks
  format and threshold; must not overlap).
- Extreme markers (high/low dots) stay; at week view they are ~6 h ≈ 11 px
  apart, which is fine for dots. Data labels on extremes, if any, are hidden
  below a scale threshold if they overlap (builder's call).
- The tide line at week view packs ~1,700 points into ~300 px. Highcharts
  handles this; no decimation needed this iteration (builder may add
  `boostThreshold`/thinning only if redraw is measurably slow).

## Constraints

- Next.js static export, client-side only, no schema change; same as the drag
  design.
- Station-local, DST-correct times (ADR 0011, 0040).
- Highcharts accessibility module stays disabled (ADR 0012).
- `npm run lint`, `npm test`, `npm run build` pass; unit tests cover the new
  code.
- **Existing tests that assert the old behavior** (owner approved changing
  them 2026-12-01; the PR lists each change):
  - `src/utils/__tests__/panController.test.ts:254` asserts ctrl-wheel and
    meta-wheel are *not* consumed.
  - `src/hooks/__tests__/useChartPan.test.tsx:134` asserts ctrl-wheel is not
    prevented.
  - `src/components/__tests__/TideChart.test.tsx:225` asserts ctrl-wheel is
    not prevented.
  - `src/components/__tests__/TideChart.test.tsx:563` asserts
    `touch-action: pan-y pinch-zoom`.
  - Tests that call `msToPx`/`pxToMs` without a scale (e.g.
    `chartScale.test.ts:16`, `panController.test.ts`, `TideChart.test.tsx`)
    keep their assertions at the default scale; only the call signature may
    gain a scale argument (or a default).

## Testing

- **Pure:** `zoomAround` keeps the anchor time at the anchor pixel (several
  anchors, scales); `clampScale` bounds incl. wide screens; wheel delta →
  factor; `tickIntervalFor`; render window and rewindow at low scales;
  pixel-based Now threshold.
- **Controller:** pinch start cancels drag/glide; pinch updates center per
  `zoomAround`; ends with one settle; no glide after pinch; ctrl/meta wheel
  zooms and is consumed; keyboard +/-; Now recenters without resetting scale;
  flick distance in time scales with zoom.
- **Hook / component:** two simulated touch pointers produce a `scaleX`
  transform without a Highcharts options change mid-gesture; on end, chart
  width = window span at the new scale, transform back to `translate3d` only,
  and the anchor time is at the same pixel before and after; ctrl+wheel
  zooms and is prevented; Safari `gesturechange` zooms and is prevented;
  station change resets scale; zoom-out triggers `ensureRange` for the wider
  span without showing the TideInfo spinner.
- **Manual (owner):** phone pinch smoothness and stretch look, iOS Safari page
  pinch blocked over the chart but working elsewhere, vertical page scroll
  over the chart, Mac trackpad pinch in Safari and Chrome, mouse ctrl+wheel.
  Note: per the PR #34 notes, a phone can't reach a local dev API; testing in
  production after deploy is the owner's accepted path.

## Docs

- New ADR **0043**: chart scale is user-zoomable between a week per screen and
  15 px/hour; stretch-then-redraw; the chart takes pinch (touch-action `pan-y`)
  and ctrl/meta wheel. Amends ADR 0042 (constant scale; ctrl/meta wheel was
  reserved; `pan-y pinch-zoom`).
- Update `web/CLAUDE.md` key decisions with 0043.

## Left to the builder

- Where scale state lives (controller vs React state + ref) and naming.
- Exact constants: wheel factor `k`, min pinch start distance, keyboard zoom
  step, tick thresholds, short day-caption format and threshold.
- Whether `msToPx`/`pxToMs` take a scale argument or are replaced by
  scale-bound helpers.
- How to handle Safari gesture events alongside pointer events, as long as
  the behavior above holds.

## Owner decisions

- Chart takes the pinch on phones; no zoom buttons (option "b").
- Approach 1: stretch during the gesture, one redraw at the end.
- The four tests that assert the old ctrl-wheel / `touch-action` behavior may
  be changed to the new behavior (approved 2026-12-01).
- Design approved as written, including the calls below (2026-12-01).

## Calls made by Claude (owner may override)

- Zoom-out limit is "a week across this viewport", not a fixed px/hour.
- Max zoom-in = default 15 px/hour.
- Zoom level is not remembered across reloads; station change resets it.
- Euclidean pinch distance; moving fingers together also pans.
- No momentum after a pinch; the remaining finger doesn't start a drag.
- Momentum stays in px/ms, so flicks cover more time when zoomed out.
- Arrow keys pan by a fraction of the viewport.
- Keyboard `+`/`-` zoom.
- Now button recenters without resetting zoom; its threshold is in pixels.
- Tick interval adapts (6 h → 12 h → days only); shorter day captions at
  week view.
- Mid-gesture prefetch for the live visible span.
- Data and re-window updates held back until a zoom gesture ends.
- iOS Safari pinch safeguards (`gesture*` and two-touch `touchmove`
  `preventDefault`) built in from the start, since phone testing happens in
  production.
- Optional extras (keyboard `+`/`-`, viewport-fraction arrow keys, pixel Now
  threshold, short day captions, mid-gesture prefetch) are planned as separate
  tasks so any one can be dropped without touching core zoom.
