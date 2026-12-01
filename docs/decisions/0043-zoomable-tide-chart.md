# 0043: The tide chart is zoomable between 15 px/hour and a week per screen

**Status:** Accepted

**Date:** 2026-12-01

**Amends:** [0042](0042-draggable-fixed-scale-tide-chart.md) (the constant scale,
the reserved ctrl/meta wheel, and `touch-action: pan-y pinch-zoom`)

## Context

ADR 0042 made the chart a draggable strip at a constant 15 px/hour. That shows
about 20 hours on a phone and about 3 days on a desktop. Looking a week ahead
takes many drags. Users need to zoom out to scan a week and zoom back in to
read details, without losing the smooth, no-redraw drag of 0042 (#32).

## Decision

- **Scale range.** `PX_PER_HOUR = 15` is the default and the maximum. The
  minimum shows one week across the viewport (`viewportWidth / 168` px/hour),
  never above 15, so a viewport wider than 2,520 px cannot zoom out. The scale
  is re-clamped when the viewport resizes.
- **Stretch, then redraw.** During a gesture the strip gets
  `translate3d(x) scaleX(live / drawn)` with `transform-origin: 0 0`, so the
  browser stretches the chart already drawn. The time under the fingers or
  cursor stays put. When the gesture settles, Highcharts redraws once at the
  new scale and window, and the transform goes back to a plain `translate3d`.
- **Input.** The chart takes pinch: the viewport has `touch-action: pan-y`,
  and it calls `preventDefault` on WebKit `gesturestart`/`gesturechange`/
  `gestureend` and on two-touch `touchmove`. One-finger vertical swipes still
  scroll the page, and page pinch still works outside the chart. Ctrl/meta
  wheel (also Chrome, Edge, and Firefox trackpad pinch) zooms around the
  cursor and is always consumed. Desktop Safari trackpad pinch arrives as
  WebKit gesture events. A pinch ends without momentum.
- **Keys.** `+`/`=` zoom in and `-`/`_` zoom out, around the center.
- **Not persisted.** A reload starts at the default scale. A station change
  resets the scale to the default (and following now).
- **Panning at any zoom.** Drag follows the finger at the current scale.
  Momentum stays in px/ms, so a flick covers more time when zoomed out. Arrow
  key and recenter distances scale by `15 / scale`. The Now button shows when
  now is more than 15 px from the center (1 hour at the default scale).
- **Axis labels.** Hour ticks are 6 h apart while 6 h spans at least 80 px,
  else 12 h apart while 12 h does, else none (day captions only). Day
  captions switch to a short form when a day is narrower than 100 px.
- **Data held back during a gesture.** Days still prefetch mid-gesture for the
  live visible span, but data that arrives, and any re-window, is applied only
  in the one redraw at the settle. No Highcharts options change during a zoom.

## Alternatives rejected

- **Live redraw, throttled (~10/s).** Labels stay crisp, but it is the
  per-frame redraw that 0042 ruled out because it stutters on mid-range phones.
- **Checkpoint redraws** once the stretch passes ~1.5x. Less distortion on big
  pinches, but mid-gesture redraws may hitch, and it adds state. Can be added
  later if the stretch looks bad on a phone.
- **Zoom buttons.** The owner chose gesture-only zoom.

## Consequences

- Text and line widths look stretched or squeezed during a gesture, then snap
  crisp at the settle. A zoom-out may show a blank edge until the redraw.
- Pinch over the chart no longer zooms the page on phones.
- At week view the strip draws about 1,700 points in ~300 px; no decimation
  for now.

## Platforms

web

## Source

Design in `docs/superpowers/specs/2026-12-01-tide-chart-zoom-design.md` (issue #32).
