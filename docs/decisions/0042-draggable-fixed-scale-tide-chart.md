# 0042: The tide chart is a draggable, fixed-scale strip with a per-day client cache

**Status:** Accepted

**Amended by:** [0043](0043-zoomable-tide-chart.md)

**Date:** 2026-11-30

**Amends:** [0023](0023-tide-chart-live-now-marker.md) (the six-hour refresh)

## Context

The chart showed a fixed 48-hour window that was recomputed every six hours.
Users could not look ahead or back, and the window size, not time, set the
horizontal scale. We want a chart that drags like a map, with a constant scale
and tide data loaded as the user moves.

## Decision

- **Scale.** `PX_PER_HOUR = 15`, constant. Panning is clamped to now plus or
  minus 365 days.
- **Strip.** The chart is one wide Highcharts strip, moved with a CSS
  `translate3d` inside a clipped viewport. Highcharts does not redraw while the
  user drags. The y-axis labels are an overlay pinned at the left edge of the
  viewport (`pointer-events: none`), so they stay put while the strip moves.
- **Rendered window.** The half span is `max(3.5 days, half the viewport + 2
  days)`, aligned to station midnights. The window is recentered when
  `center +/- (half viewport + 1 day)` leaves it. The chart redraws only when
  the rendered window, the data inside it, or the y-range changes. The Now line
  moves each minute without a full redraw: it is removed and re-added as a
  single plot line. (The design spec said a fixed 3.5 days each side. A wide
  viewport needs more, so the span grows with it.)
- **Momentum.** Releasing a drag glides with exponential decay. A single flick
  is capped at 2 px/ms. Repeated flicks accelerate: a flick in the same
  direction within 300 ms of the prior glide adds 1.5x that glide's velocity,
  then is capped at 25 px/ms.
- **Input.** Horizontal wheel and shift+wheel pan the chart. Ctrl/meta+wheel is
  left alone, reserved for zoom (#32). Arrow keys pan 3 hours and Home
  recenters. A Now button appears when now is more than 1 hour from the center.
- **Per-day cache.** Each station day is cached on the client in `useTideDays`,
  separate from `TideContext`. It fetches in chunks of at most 7 days, retries an
  errored day after 10 s, and during a glide prefetches around the predicted
  stop. It uses the existing tide query, so there is no schema change.
- **Y-range.** The y-axis range only expands, per station, so the vertical scale
  does not jump while panning.
- **Status refresh.** The six-hour refresh moved to `TideInfo` and now refreshes
  only the status card. The card shows a spinner only before the first data
  arrives. This amends 0023: the chart no longer recomputes a range on
  six-hour marks, and the once-a-minute "now" marker is unchanged.
- Times keep the per-point offset rule of [0040](0040-web-chart-offset-from-local-time.md).

## Alternatives rejected

- **B: call `setExtremes` on every frame.** Highcharts redraws the whole chart
  per frame, which is too slow for smooth dragging on phones.
- **C: a custom canvas chart.** Cheapest per frame, but it gives up Highcharts
  tooltips, axes and labels and means rebuilding them. Deferred until device
  testing shows the Highcharts strip is not smooth enough.

## Consequences

- Dragging is a compositor transform, so it stays smooth, at the cost of a
  wider chart in the DOM than the viewport.
- Follow-ups: #32 (zoom, which will replace the constant scale) and #33 (jump to
  a date).

## Platforms

web

## Source

Design in `docs/superpowers/specs/2026-11-30-draggable-tide-chart-design.md`.
