# 0044: The tide chart jumps to a date with the browser's native date input

**Status:** Accepted

**Date:** 2026-12-01

## Context

At the default scale a month of tides is about 50 phone-widths of dragging
(#33). Users want "next Saturday" or "three weeks out" in one tap, without
losing the draggable, zoomable strip of [0042](0042-draggable-fixed-scale-tide-chart.md)
and [0043](0043-zoomable-tide-chart.md).

## Decision

- **Control.** An icon button (`aria-label="Jump to date"`) is always visible and
  sits at the right edge of the row under the chart; the Now button appears to
  its left, so the calendar never moves under the finger. A transparent native
  `<input type="date">` covers the icon, so a tap or click lands on the input
  itself. iOS Safari then opens its picker natively. On iOS, `showPicker()`
  exists but does nothing and does not throw
  ([WebKit bug 261703](https://bugs.webkit.org/show_bug.cgi?id=261703)), so a
  hidden input opened from a button never shows a picker there. The input's
  click handler also calls `showPicker()`, because on desktop a click on a
  date input's text only focuses a field. The icon button underneath keeps
  keyboard access: Enter or Space calls `showPicker()`, with a `focus()` then
  `click()` fallback where it is missing or throws. (Revised 2026-12-01: the
  first version hid a 1x1 input and only opened it with `showPicker()`, which
  did nothing on iPhone.)
- **Preset and range.** On open (pointer down on the input, or the button's
  click), the input's value is the station-local day
  at the chart center. `min` and `max` are the station-local days at now minus
  and plus the pan limit (365 days). The change handler recomputes that range
  from the current time and ignores empty, partial, or out-of-range values.
- **Target.** Local noon of the picked day at the station (decision 0011),
  from the day key and the station offset lookup. Noon uses the offsets known
  at pick time; for a not-yet-loaded day across a DST change it can land an
  hour from noon (same limit as `stationMidnightOf`).
- **Motion.** `PanController.jumpTo(time)` shares the recenter motion: it
  stops any glide, ends following, jumps close first when far, animates to the
  target, and settles once. Zoom is kept. The chart prefetches around the
  target as soon as a date is picked. Picking the day already in the picker (the
  centered day) is a no-op, because browsers fire no change for an unchanged
  value; picking any other day jumps to its noon without following; Now still recenters and resumes following.

## Alternatives rejected

- **MUI X `DatePicker`.** Two new packages (pickers and a date adapter), heavier,
  and worse on phones than the native wheel.
- **A button labeled with the centered date.** The owner chose icon-only: the
  chart's day labels already show where the view is.
- **Instant snap.** Simplest, but it feels unlike the Now button's animation.

## Consequences

- The picker's look varies by browser and OS.
- On iOS the picker opens from the native tap, not from `showPicker`. iOS
  ignores `min` and `max` in its picker, so out-of-range picks are dropped by
  the change handler.
- Older desktop browsers without `showPicker` on date inputs (Firefox < 101,
  Safari < 16) get the browser's default click behaviour on the input.
- No new dependency and no backend change.

## Platforms

web

## Source

Design in `docs/superpowers/specs/2026-12-01-tide-chart-date-jump-design.md` (issue #33).
