# Tide Chart Date Jump Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A calendar icon button next to "Now" opens the native date picker; picking a day animates the tide chart to station-local noon of that day.

**Architecture:** A pure helper computes station-local noon for a day key. `PanController` gains `jumpTo(time)`, which shares the "jump close, then animate" motion with `recenter()` but does not follow the clock. `TideChart` renders an icon button plus a visually hidden `<input type="date">`, prefetches around the target, and calls `jumpTo`.

**Tech Stack:** Next.js 15 / React 18 / TypeScript, MUI 6 (`@mui/material`, `@mui/icons-material`), Jest + React Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-01-tide-chart-date-jump-design.md`

## Global Constraints

- Web only (`web/`). No backend, schema, or infra change. No new npm dependency.
- Branch: `web/chart-date-jump`. Never commit to `main`.
- Target time = station-local noon (12:00 station wall clock) of the picked day (decision 0011).
- Picker range: station-local day of `now - PAN_LIMIT_MS` to that of `now + PAN_LIMIT_MS` (`PAN_LIMIT_MS = 365 days`, `web/src/utils/chartScale.ts`).
- Zoom level is unchanged by a jump. A jump ends following; "Now" restores it.
- Button: icon-only, `aria-label="Jump to date"`, always visible, pinned at the right edge with "Now" appearing to its left (changed from "left of Now" after the final review).
- Run from `web/`: `npm run lint`, `npm test`, and `npm run build` (imports change) before each commit that touches code.
- Commit messages end with the session's Co-Authored-By / Claude-Session lines.

## Review Focus

1. **Partial or out-of-range input values** (desktop Chrome fires `input` while typing year digits, e.g. `0002-06-10`; an empty value when cleared): ignored, no jump. Test in Task 3.
2. **Picking a date while a glide or drag-momentum is running:** the glide stops and the jump wins. Test in Task 2.
3. **A zoom key (+/-) pressed during the jump animation:** the jump finishes on its target, then zooms (same as recenter). Test in Task 2.
4. **The minute clock tick after a jump** must not pull the view back to now (following is off). Test in Task 2.
5. **`showPicker` missing or throwing** (older Safari, jsdom, cross-origin iframe): fall back to focusing and clicking the input; never throws. Test in Task 3.

---

### Task 1: `stationNoonOf` helper

**Files:**
- Modify: `web/src/utils/tideDays.ts` (next to `stationMidnightOf`)
- Test: `web/src/utils/__tests__/tideDays.test.ts`

**Interfaces:**
- Produces: `export const stationNoonOf = (dayKey: string, offsetAt: OffsetLookup): number` — the instant of 12:00 station wall clock on `dayKey`.

- [ ] **Step 1: Write the failing tests** (in the existing `describe('day keys')` block; reuse the file's `springOffset`)

```ts
it('stationNoonOf is 12:00 station wall clock', () => {
    expect(stationNoonOf('2027-01-10', () => 0)).toBe(Date.parse('2027-01-10T12:00:00Z'));
    expect(stationNoonOf('2027-01-10', () => -18000)).toBe(Date.parse('2027-01-10T17:00:00Z'));
    expect(stationNoonOf('2027-01-10', () => 36000)).toBe(Date.parse('2027-01-10T02:00:00Z'));
});

it('stationNoonOf uses the offset in effect at noon on DST days', () => {
    expect(stationNoonOf('2027-03-13', springOffset)).toBe(Date.parse('2027-03-13T17:00:00Z'));
    expect(stationNoonOf('2027-03-14', springOffset)).toBe(Date.parse('2027-03-14T16:00:00Z'));
});
```

- [ ] **Step 2: Run to verify failure** — `npx jest src/utils/__tests__/tideDays.test.ts` → FAIL (`stationNoonOf` is not exported).

- [ ] **Step 3: Implement** with the same two-step offset guess as `stationMidnightOf`, starting from `keyToUtcMs(dayKey) + 12 * MS_PER_HOUR` (import `MS_PER_HOUR` if not already available). Doc comment: `/** The instant of 12:00 station wall clock on the given day. */`

- [ ] **Step 4: Run to verify pass** — same command → PASS.

- [ ] **Step 5: Commit** — `git add web/src/utils/tideDays.ts web/src/utils/__tests__/tideDays.test.ts && git commit` ("web: add stationNoonOf helper for the chart date jump (#33)").

---

### Task 2: `PanController.jumpTo`

**Files:**
- Modify: `web/src/utils/panController.ts` (`recenter()` at ~line 288, class doc comment ~line 62)
- Test: `web/src/utils/__tests__/panController.test.ts`

**Interfaces:**
- Consumes: existing `RECENTER_ANIM_MS`, `RECENTER_JUMP_THRESHOLD_MS`, `RECENTER_JUMP_TO_MS`, `animate`, `zoomOutRatio`, `clamp`.
- Produces: `jumpTo(time: number): void` — stops motion and pointer state, sets following to false, jumps to `target ∓ RECENTER_JUMP_TO_MS * ratio` first when `|center - target| > RECENTER_JUMP_THRESHOLD_MS * ratio` (target = `clamp(time)`), then animates to the target over `RECENTER_ANIM_MS` (`animate(target, RECENTER_ANIM_MS, false)`) and settles once. `recenter()` keeps its exact behavior and becomes: shared private move toward `now`, with following set true.

- [ ] **Step 1: Write the failing tests** (top-level `describe('PanController')`, near the recenter tests; `setup`, `flick`, `NOW`, `FakeClock` exist; import `PAN_LIMIT_MS` from `@/utils/chartScale`)

```ts
it('jumpTo a far date jumps to 6 h before it, animates there, settles once, and stops following', () => {
    const { c, cb, clock } = setup();
    const target = NOW + 20 * MS_PER_DAY;
    c.jumpTo(target);
    expect(c.following).toBe(false);
    expect(cb.onMove.mock.calls[0][0]).toBe(target - 6 * MS_PER_HOUR);
    clock.flushFrames(RECENTER_ANIM_MS + 16);
    expect(c.center).toBe(target);
    expect(cb.onSettle).toHaveBeenCalledTimes(1);
    expect(cb.onSettle).toHaveBeenCalledWith(target);
});

it('jumpTo into the past jumps to 6 h after the target first', () => {
    const { c, cb } = setup();
    c.jumpTo(NOW - 20 * MS_PER_DAY);
    expect(cb.onMove.mock.calls[0][0]).toBe(NOW - 20 * MS_PER_DAY + 6 * MS_PER_HOUR);
});

it('jumpTo a near time animates without a jump', () => {
    const { c, cb, clock } = setup();
    c.jumpTo(NOW + 5 * MS_PER_HOUR);
    expect(cb.onMove).not.toHaveBeenCalled();
    clock.flushFrames(16);
    expect(cb.onMove.mock.calls[0][0]).toBeGreaterThan(NOW);
    expect(cb.onMove.mock.calls[0][0]).toBeLessThan(NOW + 5 * MS_PER_HOUR);
});

it('jumpTo clamps to the pan limit', () => {
    const { c, clock } = setup();
    c.jumpTo(NOW + 400 * MS_PER_DAY);
    clock.flushFrames(RECENTER_ANIM_MS + 16);
    expect(c.center).toBe(NOW + PAN_LIMIT_MS);
});

it('jumpTo stops a glide', () => {
    const { c, clock } = setup();
    flick(c, clock);
    c.jumpTo(NOW + 3 * MS_PER_DAY);
    expect(c.isGliding()).toBe(false);
    clock.flushFrames(RECENTER_ANIM_MS + 32);
    expect(c.center).toBe(NOW + 3 * MS_PER_DAY);
});

it('the clock tick does not pull a jumped view back to now', () => {
    const { c, clock } = setup();
    c.jumpTo(NOW + 3 * MS_PER_DAY);
    clock.flushFrames(RECENTER_ANIM_MS + 16);
    c.followTo(NOW + 60_000);
    expect(c.center).toBe(NOW + 3 * MS_PER_DAY);
});
```

In the existing `describe('zoom')` block add (mirroring `'a zoom key during a recenter finishes the recenter on now, then zooms'` and `'recenter jump threshold and distance scale with zoom'`; copy their zoom-out setup):

```ts
it('a zoom key during a jump finishes the jump on its target, then zooms', () => { /* jumpTo(NOW + 3 days); flushFrames(16); key('+'); expect center === NOW + 3 days */ });
it('jump threshold and distance scale with zoom, and jumpTo keeps the scale', () => { /* zoomed out 4x: jumpTo(NOW + 20 days) first onMove === target - 24 h; scale unchanged after settle */ });
```

- [ ] **Step 2: Run to verify failure** — `npx jest src/utils/__tests__/panController.test.ts` → FAIL (`jumpTo` is not a function).

- [ ] **Step 3: Implement** `jumpTo` and refactor `recenter()` onto a shared private `moveTo(target: number, follow: boolean)`. Update the class doc comment to mention jump to a date. Existing recenter tests must pass unchanged.

- [ ] **Step 4: Run to verify pass** — same command → PASS, including all existing recenter tests.

- [ ] **Step 5: Commit** — "web: PanController.jumpTo animates to a time without following (#33)".

---

### Task 3: Date picker button in `TideChart`, plus ADR

**Files:**
- Modify: `web/src/components/TideChart.tsx` (button row at the end of the JSX; `VIEWPORT_LABEL` unchanged)
- Test: `web/src/components/__tests__/TideChart.test.tsx`
- Create: `docs/decisions/0044-chart-date-jump-native-input.md` (follow the format of `0043-zoomable-tide-chart.md`; add it to `docs/decisions/README.md` index if that file lists records)
- Modify: `web/CLAUDE.md` "Key decisions" list (add 0044)

**Interfaces:**
- Consumes: `stationNoonOf(dayKey, offsetAt)` (Task 1), `controller.jumpTo(time)` (Task 2), existing `dayKeyAt`, `PAN_LIMIT_MS`, `prefetchAround`, `hideHover`, `offsetAt`.

Behavior:
- Button row becomes `display="flex" justifyContent="flex-end" alignItems="center"`, children in order: date `IconButton` (`size="small"`, `aria-label="Jump to date"`, icon `CalendarMonthIcon` from `@mui/icons-material/CalendarMonth`), the hidden input, then the existing conditional "Now" button.
- Hidden input: `<input type="date" data-testid="tide-date-input" tabIndex={-1} aria-hidden="true">`, rendered (not `display:none`, which breaks `showPicker`), positioned absolutely inside a `position: relative` wrapper around the button, `opacity: 0`, `width/height: 1px`, `pointerEvents: 'none'`.
- Button click: compute `t = Date.now()`; set the input's `min = dayKeyAt(t - PAN_LIMIT_MS, offsetAt)`, `max = dayKeyAt(t + PAN_LIMIT_MS, offsetAt)`, `value = dayKeyAt(controller.center, offsetAt)`; then `input.showPicker()` inside `try`; if `showPicker` is not a function or throws, `input.focus()` then `input.click()`.
- Input `onChange`: read `value`; ignore unless it matches `/^\d{4}-\d{2}-\d{2}$/` and `min <= value <= max` (string compare). Otherwise: `target = stationNoonOf(value, offsetAt)`, `hideHover()`, `prefetchAround(target)`, `controllerRef.current?.jumpTo(target)`.

- [ ] **Step 1: Write the failing tests** (new `describe('date jump')` in `TideChart.test.tsx`; the test station has offset 0, `NOW = 2027-06-10T12:00Z`, viewport 300 px; `query` mock records variables)

```ts
const dateButton = () => screen.getByRole('button', { name: 'Jump to date' });
const dateInput = () => screen.getByTestId('tide-date-input') as HTMLInputElement;

it('shows the Jump to date button even when centered on now', ...)
    // render; flush; dateButton() present; Now button absent.

it('opening the picker presets the centered day and the ±365-day range, then calls showPicker', ...)
    // HTMLInputElement.prototype.showPicker = jest.fn() (delete in finally/afterEach)
    // click dateButton → value '2027-06-10', min '2026-06-10', max '2028-06-09', showPicker called once.

it('falls back to focus and click when showPicker is missing or throws', ...)
    // showPicker undefined → input focused (document.activeElement === input) and click spy called;
    // showPicker throwing → same, and no error escapes.

it('picking a date animates to local noon of that day and loads it', ...)
    // fireEvent.change(dateInput(), { target: { value: '2027-07-04' } });
    // immediately: some query call's variables cover 2027-07-04 (startDateTime <= '2027-07-04' < endDateTime by string prefix);
    // advance 600 ms; transformX() ≈ stripTranslateX(mockCapture.options.xAxis.min, Date.parse('2027-07-04T12:00:00Z'), 300);
    // Now button visible.

it('ignores partial, empty, and out-of-range values', ...)
    // after opening the picker: change to '', '0002-06-10', '2029-01-01' → transformX unchanged after 600 ms, no Now button.

it('Now returns from a jumped date and resumes following', ...)
    // jump to '2027-07-04', advance 600; click Now, advance 600; transform back at NOW; Now hidden.
```

Look at existing test helpers (`responseFor`, `Vars`) for the query variable names before writing the "loads it" assertion.

- [ ] **Step 2: Run to verify failure** — `npx jest src/components/__tests__/TideChart.test.tsx` → the new tests FAIL (no "Jump to date" button); all existing tests still pass.

- [ ] **Step 3: Implement** the button, hidden input, open handler, and change handler in `TideChart.tsx` as described above. Update the component doc comment with one line about the date jump.

- [ ] **Step 4: Run to verify pass** — same command → PASS.

- [ ] **Step 5: Write ADR 0044** "The tide chart jumps to a date with the browser's native date input": context (issue #33, a month ≈ 50 phone-widths), decision (icon button + hidden native `<input type="date">` via `showPicker()`, focus/click fallback; target is station-local noon; `jumpTo` shares the recenter motion, ends following, keeps zoom; range = pan limit), alternatives (MUI X DatePicker: two new packages, worse on phones; centered-date label button: owner chose icon-only since day labels already show position; instant snap), consequences (picker look varies by browser; Firefox/older Safari without `showPicker` use the fallback). Add it to `web/CLAUDE.md` Key decisions and the decisions index.

- [ ] **Step 6: Full verification** — from `web/`: `npm run lint` (no errors), `npm test` (all green), `npm run build` (succeeds).

- [ ] **Step 7: Commit** — "web: jump the tide chart to a chosen date (#33)" with a body describing the button, picker range, noon target, motion, and ADR 0044.
