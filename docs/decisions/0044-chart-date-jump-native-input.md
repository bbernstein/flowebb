# 0044: The tide chart jumps to a date with the browser's native date input

**Status:** Accepted

**Date:** 2026-12-01

## Context

At the default scale a month of tides is about 50 phone-widths of dragging
(#33). Users want "next Saturday" or "three weeks out" in one tap, without
losing the draggable, zoomable strip of [0042](0042-draggable-fixed-scale-tide-chart.md)
and [0043](0043-zoomable-tide-chart.md).

## Decision

- **Control.** An icon button (`aria-label="Jump to date"`) sits left of the
  Now button in the row under the chart and is always visible. It opens a
  visually hidden native `<input type="date">` with `showPicker()`. Where
  `showPicker` is missing or throws, it falls back to `focus()` then `click()`.
  The input is rendered, not `display: none`, because `showPicker` needs a
  rendered input.
- **Preset and range.** On open, the input's value is the station-local day
  at the chart center. `min` and `max` are the station-local days at now minus
  and plus the pan limit (365 days). The change handler recomputes that range
  from the current time and ignores empty, partial, or out-of-range values.
- **Target.** Local noon of the picked day at the station (decision 0011),
  from the day key and the station offset lookup, so it is DST-safe.
- **Motion.** `PanController.jumpTo(time)` shares the recenter motion: it
  stops any glide, ends following, jumps close first when far, animates to the
  target, and settles once. Zoom is kept. The chart prefetches around the
  target as soon as a date is picked. Picking today centers on today's noon
  without following; Now still recenters and resumes following.

## Alternatives rejected

- **MUI X `DatePicker`.** Two new packages (pickers and a date adapter), heavier,
  and worse on phones than the native wheel.
- **A button labeled with the centered date.** The owner chose icon-only: the
  chart's day labels already show where the view is.
- **Instant snap.** Simplest, but it feels unlike the Now button's animation.

## Consequences

- The picker's look varies by browser and OS.
- Firefox and older Safari without `showPicker` use the focus/click fallback,
  which may need a second tap on some browsers.
- No new dependency and no backend change.

## Platforms

web

## Source

Design in `docs/superpowers/specs/2026-12-01-tide-chart-date-jump-design.md` (issue #33).
