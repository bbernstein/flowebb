# Tide chart: jump to a chosen date (issue #33)

Status: approved by the owner 2026-12-01. Web only; no backend or schema change.

## Intent

At the default scale a month of tides is ~50 phone-widths of dragging. A date
picker makes "next Saturday" or "three weeks out" one tap away.

## Goals

- A calendar icon button next to the "Now" button opens a date picker.
- Picking a date centers the chart on local noon of that day at the station
  (station-local time, decision 0011).
- The target day's data loads on demand through the existing per-day cache.
- The chart stays draggable and zoomable from there; "Now" returns to now.

## Non-goals / anti-goals

- No label showing the centered date: the chart's day labels already say
  where the user is (owner chose the icon-only option A over a date-label button).
- No new npm dependency (no MUI X date pickers).
- No change to zoom level on a jump.
- No backend change.

## Approaches considered

1. **Native `<input type="date">` behind an icon button, plus a controller
   jump that reuses the "Now" motion** (chosen). Native wheel on iPhone,
   calendar on desktop, zero dependencies, consistent motion with "Now".
2. MUI X `DatePicker`: two new packages (pickers + date adapter), heavier,
   and worse on phones than the native picker.
3. Instant snap with no animation: simplest, but feels different from "Now".

## Design

- **Button:** MUI `IconButton` with a calendar icon, `aria-label="Jump to date"`,
  always visible, pinned at the right edge of the row under the chart.
  "Now" (which still shows only when away from now) appears to its left, so
  the calendar button never moves under the finger.
- **Picker:** a visually hidden native `<input type="date">`. The button calls
  `input.showPicker()` (falling back to focus/click where unsupported). Its
  value is preset to the station-local day currently centered; `min`/`max`
  are the station-local days at now ∓ 365 days (the existing pan limit,
  `PAN_LIMIT_MS`).
- **Target time:** local noon of the picked day at the station, derived from
  the day key and the station offset lookup (`offsetAt`). Noon is computed
  with the station offsets known at pick time; for a not-yet-loaded day across
  a DST change it can land an hour from noon (same limit as `stationMidnightOf`).
- **Motion:** a new `PanController.jumpTo(time)` that shares the recenter
  logic: stop motion, stop following, jump close first when far (same
  thresholds as recenter, scaled by zoom), then animate to the target
  (clamped to the pan limit) and settle. `recenter()` becomes "jump to now
  and follow".
- **Loading:** the chart prefetches around the target as soon as a date is
  picked, so the fetch starts before the animation ends; the existing
  move/settle prefetches and re-windowing do the rest.
- **Picking the day already in the picker** (the centered day) is a no-op:
  browsers fire no change event for an unchanged value. Picking any other day
  jumps to its noon (not following); "Now" still recenters and resumes
  following.
- **Decision record:** a short ADR for the native date input choice.

## Tests

- `panController`: `jumpTo` — far and near targets, clamping, stops following,
  stops a glide, settles at the target; `recenter` behavior unchanged.
- Helper for station-local noon of a day key (including a DST day).
- `TideChart`: the button renders, picking a date moves the view to that day's
  noon and requests that day's tides; input min/max/value are set.

## Left to the builder

Icon choice (`CalendarMonth` or similar), exact hidden-input styling, and
where the noon helper lives (`utils/tideDays.ts` fits).
