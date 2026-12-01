# Tide Chart Zoom Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let users zoom the web tide chart (pinch on touch, ctrl/cmd+wheel and trackpad pinch on desktop, `+`/`-` keys) from the default 15 px/hour out to one week per viewport, anchored on the gesture point (issue #32).

**Architecture:** The scale (px/hour) becomes state owned by `PanController` (live) and `TideChart` (rendered). During a zoom gesture the strip is stretched with CSS `scaleX` on top of its `translate3d`; when the gesture settles, `TideChart` commits the new scale, recomputes the rendered window, and Highcharts redraws once. All time↔pixel math takes the scale as a parameter (defaulting to 15 so existing call sites and tests keep their meaning).

**Tech Stack:** Next.js 15 static export, React 18, TypeScript, Highcharts + highcharts-react-official, MUI, Jest + React Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-01-tide-chart-zoom-design.md` (read it; this plan argues from it). Background: `docs/superpowers/specs/2026-11-30-draggable-tide-chart-design.md`, `docs/decisions/0042-draggable-fixed-scale-tide-chart.md`.

## Global Constraints

- Web only. No change to `backend/`, `infra/`, `firmware/`, or `backend/graph/schema.graphql`.
- Run every command from `web/`. Before each commit: `npm run lint` and `npm test` pass. Task 5 also runs `npm run build`.
- Default and maximum scale: **15 px/hour** (`PX_PER_HOUR`). Minimum: the viewport shows **7 days** (`viewportWidth / 168` px/hour), never above 15.
- No Highcharts redraw (no options change) during a zoom gesture frame; exactly one redraw when it settles.
- Every displayed time stays station-local and DST-correct (ADR 0011, 0040).
- Owner approved changing exactly these existing tests to the new behavior: `panController.test.ts` "horizontal wheel pans forward and is consumed; vertical wheel and ctrl-wheel are not…" (~line 254), `useChartPan.test.tsx` ctrl-wheel not prevented (~line 134), `TideChart.test.tsx` ctrl-wheel not prevented (~line 225), `TideChart.test.tsx` "lets the page scroll vertically and pinch-zoom over the chart" (~line 563). Any **other** existing test that fails: stop and report; do not change it.
- Commit messages end with:
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_01HTgPMMfHnWkvAXt3HFJahJ
  ```
- Branch: `web/chart-zoom` (already exists; never commit to `main`).

## Review Focus

1. **Viewport resize while zoomed out** (phone rotation, window resize): scale is re-clamped to the new width's limits and the chart redraws once without a jump. → Task 2 test `setViewportWidth re-clamps the scale and settles`; Task 5 test `re-clamps the scale when the viewport narrows`.
2. **Station change while zoomed:** the new station starts at 15 px/hour, centered on now. → Task 5 test `resets to the default scale on station change`.
3. **Zoom near the ±365-day pan bound:** center is clamped, never NaN, scale still applied. → Task 2 test `zoom near the pan bound clamps the center`.
4. **Degenerate pinch** (fingers start <20 px apart, or a second finger lands on the same spot): no zoom, no Infinity/NaN scale. → Task 3 test `ignores a pinch that starts with fingers closer than MIN_PINCH_DIST_PX`.
5. **Data or a re-window arrives mid-pinch:** options don't change until the gesture settles; the settle redraw includes the new data. → Task 5 test `holds data updates during a zoom gesture and applies them on settle`.

---

### Task 1: Scale-aware time↔pixel math and zoom helpers

**Files:**
- Modify: `web/src/utils/chartScale.ts`
- Create: `web/src/utils/chartZoom.ts`
- Test: `web/src/utils/__tests__/chartScale.test.ts` (add cases; existing assertions unchanged), create `web/src/utils/__tests__/chartZoom.test.ts`

**Interfaces:**
- Produces (in `chartScale.ts`; the new last parameter defaults to `PX_PER_HOUR`, so existing calls are unchanged):
  - `msToPx(ms: number, pxPerHour = PX_PER_HOUR): number`
  - `pxToMs(px: number, pxPerHour = PX_PER_HOUR): number`
  - `stripTranslateX(stripStartTime, centerTime, viewportWidth, pxPerHour = PX_PER_HOUR): number`
  - `renderWindowFor(centerTime, offsetAt, viewportWidth, pxPerHour = PX_PER_HOUR): RenderWindow`
  - `needsRewindow(win, centerTime, viewportWidth, pxPerHour = PX_PER_HOUR): boolean`
- Produces (in `chartZoom.ts`):
  - `MAX_PX_PER_HOUR = PX_PER_HOUR` (15), `ZOOM_OUT_SPAN_HOURS = 168`
  - `minPxPerHour(viewportWidth: number): number`: `viewportWidth > 0 ? Math.min(MAX_PX_PER_HOUR, viewportWidth / ZOOM_OUT_SPAN_HOURS) : MAX_PX_PER_HOUR`
  - `clampScale(pxPerHour: number, viewportWidth: number): number`: bounds `[minPxPerHour(w), MAX_PX_PER_HOUR]`; a non-finite input returns `MAX_PX_PER_HOUR`
  - `timeAtX(centerTime: number, x: number, viewportWidth: number, pxPerHour: number): number`: the time at viewport x
  - `centerForAnchor(anchorTime: number, anchorX: number, viewportWidth: number, pxPerHour: number): number`: the center that puts `anchorTime` at `anchorX`
  - `zoomAround(centerTime, anchorX, viewportWidth, oldPxPerHour, newPxPerHour): number`: equals `centerForAnchor(timeAtX(center, anchorX, w, old), anchorX, w, new)`
  - `WHEEL_ZOOM_K = Math.log(1.2) / 100`; `wheelZoomFactor(deltaYPx: number): number`: `exp(-deltaYPx × WHEEL_ZOOM_K)` clamped to `[0.5, 2]` (positive deltaY means scroll down, which zooms out; a 100 px notch gives 1/1.2)
  - `MIN_TICK_SPACING_PX = 80`; `tickIntervalFor(pxPerHour: number): number | null`: `6 × MS_PER_HOUR` when `6 × pxPerHour ≥ 80`, else `12 × MS_PER_HOUR` when `12 × pxPerHour ≥ 80`, else `null` (no hour ticks)
  - `SHORT_DAY_LABEL_BELOW_PX = 100`; `useShortDayLabels(pxPerHour: number): boolean`: `24 × pxPerHour < 100`

- [ ] **Step 1: Write failing tests**

In `chartScale.test.ts`, add:
```ts
it('converts at a given scale', () => {
    expect(msToPx(MS_PER_HOUR, 2)).toBe(2);
    expect(pxToMs(2, 2)).toBe(MS_PER_HOUR);
    expect(stripTranslateX(0, 10 * MS_PER_HOUR, 300, 3)).toBe(150 - 30);
});
it('render window grows in time when zoomed out', () => {
    const w15 = renderWindowFor(NOW, offsetAt, 300);
    const w2 = renderWindowFor(NOW, offsetAt, 300, 300 / 168);
    expect(w2.endTime - w2.startTime).toBeGreaterThan(w15.endTime - w15.startTime);
    // the viewport (7 days) plus 1 day each side fits
    expect(needsRewindow(w2, NOW, 300, 300 / 168)).toBe(false);
});
```
(Use whatever `NOW`/`offsetAt` fixtures the file already has.)

In new `chartZoom.test.ts`:
```ts
it('minPxPerHour is a week per viewport, capped at 15', () => {
    expect(minPxPerHour(336)).toBe(2);
    expect(minPxPerHour(5000)).toBe(15);
    expect(minPxPerHour(0)).toBe(15);
});
it('clampScale bounds the scale', () => {
    expect(clampScale(100, 336)).toBe(15);
    expect(clampScale(0.1, 336)).toBe(2);
    expect(clampScale(7, 336)).toBe(7);
    expect(clampScale(NaN, 336)).toBe(15);
});
it.each([
    [0, 15, 3], [150, 15, 3], [300, 15, 3], [40, 2, 15], [260, 15, 2],
])('zoomAround keeps the anchor time at x=%d (%d -> %d px/h)', (x, oldS, newS) => {
    const c = Date.UTC(2026, 11, 1, 12);
    const anchorTime = timeAtX(c, x, 300, oldS);
    const next = zoomAround(c, x, 300, oldS, newS);
    expect(timeAtX(next, x, 300, newS)).toBeCloseTo(anchorTime, -1);
});
it('zoomAround at the viewport center leaves the center unchanged', () => {
    const c = 1_000_000_000;
    expect(zoomAround(c, 150, 300, 15, 2)).toBeCloseTo(c);
});
it('wheelZoomFactor: notch = 1.2x, sign, clamp', () => {
    expect(wheelZoomFactor(100)).toBeCloseTo(1 / 1.2);
    expect(wheelZoomFactor(-100)).toBeCloseTo(1.2);
    expect(wheelZoomFactor(0)).toBe(1);
    expect(wheelZoomFactor(10_000)).toBe(0.5);
    expect(wheelZoomFactor(-10_000)).toBe(2);
});
it('tickIntervalFor picks 6h, 12h, or none', () => {
    expect(tickIntervalFor(15)).toBe(6 * MS_PER_HOUR);
    expect(tickIntervalFor(13.34)).toBe(6 * MS_PER_HOUR);
    expect(tickIntervalFor(10)).toBe(12 * MS_PER_HOUR);
    expect(tickIntervalFor(6.67)).toBe(12 * MS_PER_HOUR);
    expect(tickIntervalFor(2)).toBeNull();
});
it('useShortDayLabels below 100 px per day', () => {
    expect(useShortDayLabels(15)).toBe(false);
    expect(useShortDayLabels(4)).toBe(true);
});
```
Note: `useShortDayLabels` is a plain function, not a React hook. If the lint `react-hooks/rules-of-hooks` rule complains about the `use` prefix, name it `shortDayLabels` instead and adjust Task 4.

- [ ] **Step 2: Run tests, confirm the new ones fail**

Run: `npx jest src/utils/__tests__/chartScale.test.ts src/utils/__tests__/chartZoom.test.ts`
Expected: FAIL (wrong arity results; module `chartZoom` not found).

- [ ] **Step 3: Implement**

Add the `pxPerHour` parameters in `chartScale.ts`. `renderHalfSpan(viewportWidth, pxPerHour)` uses `pxToMs(viewportWidth / 2, pxPerHour)`, and `needsRewindow` uses the scale for its margin. Create `chartZoom.ts` with the signatures above.

- [ ] **Step 4: Run tests, confirm they pass**

Run: `npx jest src/utils && npm run lint`
Expected: PASS, lint clean. Existing `chartScale.test.ts` assertions untouched.

- [ ] **Step 5: Commit**

```bash
git add src/utils/chartScale.ts src/utils/chartZoom.ts src/utils/__tests__/chartScale.test.ts src/utils/__tests__/chartZoom.test.ts
git commit   # message: "web: scale-aware chart math and zoom helpers (#32)" + body + trailers
```

---

### Task 2: PanController owns the live scale and zooms

**Files:**
- Modify: `web/src/utils/panController.ts`
- Test: `web/src/utils/__tests__/panController.test.ts`

**Interfaces:**
- Consumes: Task 1 `pxToMs(px, s)`, `clampScale`, `timeAtX`, `centerForAnchor`, `zoomAround`, `wheelZoomFactor`, `MAX_PX_PER_HOUR`.
- Produces:
  - `PanCallbacks` gains `onZoomStart(): void`. It is called once when a zoom gesture (pinch, Safari gesture, or the first ctrl/meta-wheel event of a burst) begins. The end of any zoom is reported through the existing `onSettle(center)`.
  - `WheelMods` unchanged. `wheel(deltaX, deltaY, mods, anchorX?: number): boolean`. `anchorX` defaults to `viewportWidth / 2`.
  - `get scale(): number` (live px/hour; starts at `MAX_PX_PER_HOUR`)
  - `isZooming(): boolean` (mode `'zooming'`)
  - `setViewportWidth(width: number): void`: stores the width and re-clamps the scale. If the scale changed and the controller is idle, it calls `onSettle(center)`.
  - `zoomStart(anchorX: number): void`: stops any glide, animation or wheel settle; resets pointer state with no momentum; records `startScale = scale` and `anchorTime = timeAtX(center, anchorX, width, scale)`; mode `'zooming'`; calls `onZoomStart()`.
  - `zoomUpdate(factor: number, anchorX: number): void`: does nothing unless zooming. Sets `scale = clampScale(startScale × factor, width)` and the center to `centerForAnchor(anchorTime, anchorX, width, scale)` (clamped, through `setCenter`, which calls `onMove`). If `|anchorX − width/2| > 0.5` or the center changed, following ends.
  - `zoomEnd(): void`: if zooming, mode `'idle'`, then `onSettle(center)`.
  - `export const KEY_ZOOM_FACTOR = 1.5`

**Behavior to implement:**
- Every px→ms conversion uses the live scale: drag (`pointerMove`), glide step, `onGlideTarget` prediction, and wheel pan. Momentum constants stay in px/ms.
- **Ctrl/meta wheel:** always consumed (returns `true`), even when `deltaY` is 0. While pressed or dragging it is consumed and ignored. Otherwise:
  - If not already in a wheel zoom burst: `stopMotion()`, call `onZoomStart()`, mode `'zooming'`.
  - Apply `scale = clampScale(scale × wheelZoomFactor(deltaY), width)` around `anchorX` via `zoomAround`.
  - Restart the `WHEEL_SETTLE_MS` timer; when it fires: mode idle, `onSettle`.
  - The same following rule as `zoomUpdate`.
- **Keys:** `+` and `=` zoom in by `KEY_ZOOM_FACTOR`; `-` and `_` zoom out by `KEY_ZOOM_FACTOR`. Both anchor at the viewport center and apply at once (no animation; a simplification of the spec's "short animation"). Then `onSettle` right away. Following is kept because the anchor is the center. Return `true`. Ignored and consumed while pressed or dragging.
- **Arrow keys:** pan by `KEY_PAN_MS × (MAX_PX_PER_HOUR / scale)`, so 3 h at the default and more when zoomed out.
- **`recenter()`:** the jump threshold and jump-to distance scale the same way (`RECENTER_JUMP_THRESHOLD_MS × MAX/scale`, `RECENTER_JUMP_TO_MS × MAX/scale`). It never changes the scale.
- **`stopMotion()`:** also ends `'zooming'` (sets idle) and clears the wheel-zoom burst flag. A `pointerDown` during a zoom counts as interrupting movement (so it settles, as today).
- The exported constants `KEY_PAN_MS`, `RECENTER_JUMP_THRESHOLD_MS`, `RECENTER_JUMP_TO_MS` keep their values.

- [ ] **Step 1: Write failing tests**

Add `onZoomStart: jest.fn<void, []>()` to `makeCallbacks`, and call `c.setViewportWidth(300)` in `setup`. Change the approved test (~line 254): keep its horizontal, vertical and shift assertions, and change the ctrl and meta lines to:
```ts
expect(c.wheel(30, 0, { ...noMods, ctrl: true })).toBe(true);
expect(c.wheel(30, 0, { ...noMods, meta: true })).toBe(true);
```
and rename it to `'horizontal wheel pans forward and is consumed; vertical wheel is not; ctrl/meta wheel is consumed for zoom; shift+vertical pans'`. Add:
```ts
it('starts at 15 px/hour', () => { expect(setup().c.scale).toBe(15); });
it('ctrl-wheel zooms out around the cursor, then settles once', () => {
    const { c, cb } = setup();
    const anchor = timeAtX(c.center, 60, 300, 15);
    expect(c.wheel(0, 100, { ...noMods, ctrl: true }, 60)).toBe(true);
    expect(cb.onZoomStart).toHaveBeenCalledTimes(1);
    expect(c.scale).toBeCloseTo(15 / 1.2);
    expect(timeAtX(c.center, 60, 300, c.scale)).toBeCloseTo(anchor, -1);
    c.wheel(0, 100, { ...noMods, ctrl: true }, 60);
    expect(cb.onZoomStart).toHaveBeenCalledTimes(1);
    expect(c.isZooming()).toBe(true);
    jest.advanceTimersByTime(WHEEL_SETTLE_MS);
    expect(c.isZooming()).toBe(false);
    expect(cb.onSettle).toHaveBeenCalledTimes(1);
    expect(c.following).toBe(false);
});
it('pinch: zoomStart cancels a glide without momentum; update follows the anchor; end settles', () => {
    const { c, cb, clock } = setup();
    flick(c, clock);
    expect(c.isGliding()).toBe(true);
    c.zoomStart(100);
    expect(c.isGliding()).toBe(false);
    expect(clock.pending).toBe(0);
    const anchor = timeAtX(c.center, 100, 300, 15);
    c.zoomUpdate(0.5, 100);
    expect(c.scale).toBe(7.5);
    expect(timeAtX(c.center, 100, 300, 7.5)).toBeCloseTo(anchor, -1);
    c.zoomUpdate(0.5, 140); // fingers moved right together: pans
    expect(timeAtX(c.center, 140, 300, 7.5)).toBeCloseTo(anchor, -1);
    c.zoomEnd();
    expect(cb.onSettle).toHaveBeenLastCalledWith(c.center);
    expect(c.isZooming()).toBe(false);
});
it('zoom clamps to [week per viewport, 15]', () => {
    const { c } = setup();
    c.zoomStart(150); c.zoomUpdate(100, 150); expect(c.scale).toBe(15);
    c.zoomUpdate(0.001, 150); expect(c.scale).toBeCloseTo(300 / 168);
});
it('zoom anchored at the center keeps following', () => {
    const { c } = setup();
    c.zoomStart(150); c.zoomUpdate(0.5, 150); c.zoomEnd();
    expect(c.following).toBe(true);
});
it('+/- keys zoom around the center and settle immediately', () => {
    const { c, cb } = setup();
    expect(c.key('-')).toBe(true);
    expect(c.scale).toBeCloseTo(15 / KEY_ZOOM_FACTOR);
    expect(cb.onSettle).toHaveBeenCalledTimes(1);
    expect(c.key('=')).toBe(true);
    expect(c.scale).toBeCloseTo(15);
    expect(c.following).toBe(true);
});
it('a flick covers more time when zoomed out', () => {
    const a = setup(); flick(a.c, a.clock); a.clock.flushFrames(5000);
    const b = setup(); b.c.key('-'); b.c.key('-'); flick(b.c, b.clock); b.clock.flushFrames(5000);
    expect(Math.abs(b.c.center - NOW)).toBeGreaterThan(Math.abs(a.c.center - NOW) * 2);
});
it('arrow keys pan farther when zoomed out', () => {
    const { c, clock } = setup();
    c.key('-'); c.key('ArrowRight'); clock.flushFrames(KEY_ANIM_MS + 32);
    expect(c.center - NOW).toBeCloseTo(KEY_PAN_MS * KEY_ZOOM_FACTOR, -3);
});
it('setViewportWidth re-clamps the scale and settles', () => {
    const { c, cb } = setup();
    c.zoomStart(150); c.zoomUpdate(0.01, 150); c.zoomEnd(); // 300/168
    cb.onSettle.mockClear();
    c.setViewportWidth(1200);
    expect(c.scale).toBeCloseTo(1200 / 168);
    expect(cb.onSettle).toHaveBeenCalledTimes(1);
});
it('zoom near the pan bound clamps the center', () => {
    const { c } = setup(NOW + PAN_LIMIT_MS);
    c.zoomStart(299); c.zoomUpdate(0.2, 0);
    expect(Number.isFinite(c.center)).toBe(true);
    expect(c.center).toBeLessThanOrEqual(NOW + PAN_LIMIT_MS);
});
it('recenter keeps the scale', () => {
    const { c } = setup(); c.key('-'); const s = c.scale; c.recenter();
    expect(c.scale).toBe(s);
});
```
Add `jest.useFakeTimers()` where the file doesn't already have it, and import the new names.

- [ ] **Step 2: Run tests, confirm the new ones fail**

Run: `npx jest src/utils/__tests__/panController.test.ts`
Expected: FAIL (`scale`, `zoomStart`, … not defined; ctrl-wheel returns false).

- [ ] **Step 3: Implement the interfaces and behavior above in `panController.ts`**

To keep the build type-correct, also add the pass-through `onZoomStart: () => cbRef.current.onZoomStart()` to the callbacks object in `useChartPan.ts`, and a no-op `onZoomStart: () => {}` to the `callbacks` object in `TideChart.tsx`. Task 3 tests the first and Task 5 replaces the second.

- [ ] **Step 4: Run tests**

Run: `npm test && npm run lint && npx tsc --noEmit`
Expected: PASS. Every pre-existing test passes unchanged except the approved `panController` one.

- [ ] **Step 5: Commit** (`web: pan controller zoom state, pinch/wheel/key zoom (#32)`)

---

### Task 3: useChartPan wires pinch, Safari gestures, and ctrl-wheel anchors

**Files:**
- Modify: `web/src/hooks/useChartPan.ts`
- Test: `web/src/hooks/__tests__/useChartPan.test.tsx`

**Interfaces:**
- Consumes: Task 2 `controller.zoomStart(anchorX)`, `zoomUpdate(factor, anchorX)`, `zoomEnd()`, `wheel(dx, dy, mods, anchorX)`, `isZooming()`, `PanCallbacks.onZoomStart`.
- Produces: `export const MIN_PINCH_DIST_PX = 20`. `useChartPan` passes `onZoomStart` through to `cb.onZoomStart`, which is required on `PanCallbacks`. The hook's signature is otherwise unchanged.

**Behavior (in `attach`):**
- Viewport-relative x is `clientX − el.getBoundingClientRect().left`.
- **Wheel:** pass that x as `anchorX` to `controller.wheel`.
- **Touch pointers:** keep a `Map<pointerId, {x, y}>` of active `pointerType === 'touch'` pointers (client coordinates). Touch stays out of the existing single-pointer path once a second touch is down.
  - When a second touch pointer goes down while exactly one touch is tracked, the hook computes the start distance (Euclidean) and the midpoint. If the distance is `< MIN_PINCH_DIST_PX`, it ignores the second finger (no pinch). Otherwise it ends the first pointer's single-pointer tracking (`release(...)` without `pointerUp`), calls `controller.zoomStart(midX)`, captures both pointers, and sets `pinching = true`.
  - On `pointermove` of either pinch pointer: `controller.zoomUpdate(dist / startDist, midX)`.
  - On `pointerup`/`pointercancel` of either pinch pointer: `controller.zoomEnd()`, `pinching = false`. Set `lockedPointer` to the remaining finger: its moves and up are ignored (no drag, no tap) until it lifts.
  - A third touch is ignored.
- **WebKit gestures** (`gesturestart`/`gesturechange`/`gestureend`; non-standard, so type them locally as `Event & { scale: number; clientX: number }`):
  - Always `preventDefault()`.
  - Drive the controller only when no touch pointers are tracked (desktop Safari trackpad): start with `zoomStart(x)`, then `zoomUpdate(e.scale, x)`, then `zoomEnd()`. On iOS, the touch-pointer path already drives the pinch.
- **`touchmove`** listener with `{ passive: false }`: `preventDefault()` when `e.touches.length >= 2`. Never for one touch.
- `detach` removes the new listeners. If a pinch is active, it calls `controller.zoomEnd()`.

- [ ] **Step 1: Write failing tests**

Change the approved test (~line 134) to `expect(fireEvent.wheel(el, { deltaX: 30, ctrlKey: true })).toBe(false); // consumed for zoom`. Add tests. Use the file's existing `FakePointerEvent`; give it `pointerType: 'touch'`, `isPrimary` true for the first finger and false for the second. Stub `getBoundingClientRect` to `{ left: 10, … }` and `clientWidth` to 300:
```ts
it('ctrl-wheel passes the viewport-relative cursor x as the anchor', () => {
    // spy controller.wheel; fire wheel at clientX 70 with ctrlKey
    expect(wheelSpy).toHaveBeenCalledWith(0, 100, expect.objectContaining({ ctrl: true }), 60);
});
it('two touch pointers pinch: zoomStart at the midpoint, update by distance ratio, end on lift', () => {
    // down id1 x=110, down id2 x=210 (mid 150 rel), move id2 to 310
    expect(zoomStart).toHaveBeenCalledWith(150);
    expect(zoomUpdate).toHaveBeenLastCalledWith(2, 200);
    // up id2
    expect(zoomEnd).toHaveBeenCalledTimes(1);
    // move id1 then up id1: no pointerMove/pointerUp reached the controller
});
it('ignores a pinch that starts with fingers closer than MIN_PINCH_DIST_PX', () => {
    // down id1 x=110, down id2 x=115
    expect(zoomStart).not.toHaveBeenCalled();
});
it('a second finger cancels a one-finger drag without a glide', () => {
    // down id1, move 50px (drag), down id2 100px away
    expect(controller.isGliding()).toBe(false);
    expect(zoomStart).toHaveBeenCalled();
});
it('prevents two-finger touchmove but not one-finger touchmove', () => {
    // fireEvent.touchMove(el, { touches: [{}, {}] }) → false; one touch → true
});
it('Safari gesture events zoom when no touch pointers are down and are always prevented', () => {
    // dispatch new Event('gesturestart', { cancelable: true }) with scale 1, clientX 160
    // gesturechange scale 0.5, gestureend
    expect(zoomStart).toHaveBeenCalledWith(150);
    expect(zoomUpdate).toHaveBeenCalledWith(0.5, 150);
    expect(zoomEnd).toHaveBeenCalled();
    // each event's defaultPrevented === true
});
it('Safari gesture events do not drive zoom while a touch pinch is active', () => { /* … */ });
it('passes onZoomStart through to the callbacks', () => { /* … */ });
```
Implementers fill in the event plumbing in the file's existing style. The assertions above are the required ones.

- [ ] **Step 2: Run, confirm the new tests fail**

Run: `npx jest src/hooks/__tests__/useChartPan.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement the behavior above in `useChartPan.ts`**

- [ ] **Step 4: Run** `npx jest src/hooks src/utils && npm run lint`. Expected: PASS. Pre-existing tests (except the approved one) pass unchanged.

- [ ] **Step 5: Commit** (`web: pinch, WebKit gesture, and anchored ctrl-wheel input for chart zoom (#32)`)

---

### Task 4: Chart options follow the scale

**Files:**
- Modify: `web/src/components/tideChartOptions.ts`
- Test: `web/src/components/__tests__/tideChartOptions.test.ts`

**Interfaces:**
- Consumes: Task 1 `msToPx(ms, s)`, `tickIntervalFor`, `useShortDayLabels` (or `shortDayLabels`).
- Produces:
  - `StripOptionsInput.pxPerHour?: number` (default `PX_PER_HOUR`)
  - `formatDayLabel(t, offsetAt, short = false): string`. `short` gives `"Tue 1"` (weekday and day number); the default is unchanged (`"Tue Dec 1"`).

**Behavior:**
- `chart.width = msToPx(window span, pxPerHour)`.
- `xAxis.tickInterval = tickIntervalFor(pxPerHour) ?? MS_PER_DAY`.
- `xAxis.labels.enabled = tickIntervalFor(pxPerHour) !== null`.
- Day plot-line labels use `formatDayLabel(t, offsetAt, useShortDayLabels(pxPerHour))`.
- Everything else is unchanged.

- [ ] **Step 1: Failing tests**
```ts
it('defaults to 15 px/hour and 6-hour labeled ticks', () => {
    const o = buildStripOptions(baseInput);
    expect(o.chart!.width).toBe(msToPx(span));
    expect((o.xAxis as any).tickInterval).toBe(6 * MS_PER_HOUR);
    expect((o.xAxis as any).labels.enabled).not.toBe(false);
});
it('zoomed: width follows the scale; 12-hour ticks at 10 px/h', () => {
    const o = buildStripOptions({ ...baseInput, pxPerHour: 10 });
    expect(o.chart!.width).toBe(msToPx(span, 10));
    expect((o.xAxis as any).tickInterval).toBe(12 * MS_PER_HOUR);
});
it('week view: no hour labels, short day captions', () => {
    const o = buildStripOptions({ ...baseInput, pxPerHour: 2 });
    expect((o.xAxis as any).labels.enabled).toBe(false);
    const dayLine = (o.xAxis as any).plotLines.find((p: any) => p.id?.startsWith('day-'));
    expect(dayLine.label.text).toMatch(/^[A-Z][a-z]{2} \d{1,2}$/);
});
it('formatDayLabel short form', () => {
    expect(formatDayLabel(Date.UTC(2026, 11, 1, 8), () => -8 * 3600, true)).toBe('Tue 1');
});
```
(Use the file's existing fixtures for `baseInput` and `span`. The existing DST label tests stay unchanged.)

- [ ] **Step 2: Run** `npx jest src/components/__tests__/tideChartOptions.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx jest src/components/__tests__/tideChartOptions.test.ts && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** (`web: chart width, tick density, and day captions follow the zoom scale (#32)`)

---

### Task 5: TideChart stretches during zoom and redraws once on settle; ADR 0043

**Files:**
- Modify: `web/src/components/TideChart.tsx`
- Test: `web/src/components/__tests__/TideChart.test.tsx`
- Create: `docs/decisions/0043-zoomable-tide-chart.md`
- Modify: `web/CLAUDE.md` (Key decisions list: add 0043 next to 0042), `docs/decisions/0042-draggable-fixed-scale-tide-chart.md` (add a line `**Amended by:** [0043](0043-zoomable-tide-chart.md)` under Status), `docs/decisions/README.md` if it has an index (add 0043 in the same format)

**Interfaces:**
- Consumes:
  - Task 1: `msToPx`, `pxToMs`, `stripTranslateX`, `renderWindowFor`, `needsRewindow` with a scale.
  - Task 2: `controller.scale`, `isZooming()`, `setViewportWidth(w)`, `onZoomStart`.
  - Task 4: `pxPerHour` input to `buildStripOptions`.

**Behavior:**
- **Rendered scale:** React state `scale` (initially `PX_PER_HOUR`) plus `scaleRef`. It is the scale the strip was last drawn at. The strip's `style.width`, the error-day overlays' `left`/`width`, and `buildStripOptions({ …, pxPerHour: scale })` all use it.
- **Transform:**
  - `applyTransform` computes `live = controller.scale` and `x = stripTranslateX(committedWin.startTime, controller.center, width, live)`.
  - It writes `translate3d(${x}px,0,0)`, plus ` scaleX(${live / renderedScale})` when the ratio isn't 1.
  - The strip gets `transformOrigin: '0 0'`.
  - `currentTranslateX`/`visibleRange` use the same scales (visible range in strip px: `left = -x / ratio`, `right = (width - x) / ratio`).
- **Zoom start** (`onZoomStart`):
  - Hide the tooltip and remove the custom crosshair, as `onDragStart` does, but don't set the grabbing cursor.
  - Set `zooming` state to true.
- **During zoom** (`onMove` while `controller.isZooming()`):
  - Apply the transform.
  - Prefetch, throttled as today, using `pxToMs(width, controller.scale)`.
  - Skip `rewindowIfNeeded`.
- **Settle** (`onSettle`):
  - If `controller.scale !== scaleRef.current`, set the `scale` state to it and set `win` to `renderWindowFor(center, offsetAt, width, newScale)` in the same handler, so React batches them into one render. Update `requestedWinRef`.
  - Set `zooming` to false.
  - Otherwise behave as today, with prefetch and rewindow using the live scale.
  - The `useLayoutEffect` that places the strip also depends on `scale`, so the redraw and the transform reset (ratio 1) happen before paint.
- **Hold back mid-gesture:**
  - Add `const viewVersion = zooming ? frozenVersionRef.current : version`. Record `frozenVersionRef.current = version` when `zooming` turns true.
  - `days`, `freshData`, and the y-range effect key on `viewVersion` instead of `version`.
  - So no options object changes while zooming. The settle render picks up everything that arrived.
- **Width:** an effect on `[controller, width]` calls `controller.setViewportWidth(width)`. Its re-clamp `onSettle` commits the new scale through the same path.
- **Now button:** `SHOW_NOW_THRESHOLD_PX = 15`. Show when `msToPx(|center − now|, controller.scale) > 15`, in both places that compute `showNow`.
- **Prefetch:** `prefetchAround(center)` uses `pxToMs(width, controller.scale)`. `onGlideTarget` stays the same.
- **Viewport:**
  - `touchAction: 'pan-y'`.
  - `VIEWPORT_LABEL` = `'Tide chart. Drag or use arrow keys to move through time; pinch, ctrl+scroll, or plus and minus keys zoom; Home returns to now.'`
- **Station change:** reset `scale` to `PX_PER_HOUR` and `zooming` to false in the same block that resets `win`/`yRange`. The new controller starts at 15, and the effect calls `setViewportWidth`.
- **Component doc comment:** update it to say the scale is zoomable.

**ADR 0043** (same format as 0042: Status Accepted, Date 2026-12-01, `**Amends:** [0042](…)`, Context / Decision / Alternatives rejected / Consequences / Platforms `web` / Source = the spec path). The Decision lists:
- the 15 px/hour default and max, and the one-week-per-viewport min;
- stretch-then-redraw;
- the chart takes pinch (`touch-action: pan-y`, WebKit gesture and two-touch `touchmove` `preventDefault`) and ctrl/meta wheel;
- keys `+`/`=`/`-`/`_`;
- the zoom is not persisted and resets on station change;
- momentum in px, arrow/recenter distances scaled by 15/scale, a 15 px Now-button threshold;
- tick density 6 h / 12 h / none, short day captions;
- data held back during the gesture.

Alternatives rejected: live redraw, checkpoint redraws, zoom buttons.

- [ ] **Step 1: Failing tests** (the file's existing harness; `clientWidth` mocked to 300)

Change the approved tests:
- ~line 225: `expect(fireEvent.wheel(vp, { deltaX: 60, deltaY: 0, ctrlKey: true })).toBe(false)` (consumed for zoom; rename the variable).
- ~line 563: rename to `'lets the page scroll vertically; the chart takes pinch'` and assert `toContain('pan-y')` and `not.toContain('pan-y pinch-zoom')`.

Add:
```ts
it('ctrl+wheel stretches the strip without changing options, then redraws once at the new scale', async () => {
    const before = mockCapture.renders;
    const opts = mockCapture.options;
    fireEvent.wheel(vp, { deltaY: 100, ctrlKey: true, clientX: 150 });
    expect(strip.style.transform).toMatch(/scaleX\(0\.83/);
    expect(mockCapture.options).toBe(opts);
    await act(async () => { jest.advanceTimersByTime(WHEEL_SETTLE_MS); });
    expect(mockCapture.renders).toBe(before + 1);
    expect(mockCapture.options.chart.width).toBe(msToPx(winSpan(), 15 / 1.2));
    expect(strip.style.transform).not.toMatch(/scaleX/);
});
it('the anchor time stays under the cursor across the settle redraw', () => {
    // time at clientX before (from translate + scale) equals time at clientX after settle
});
it('holds data updates during a zoom gesture and applies them on settle', async () => {
    // start wheel zoom; resolve a pending ensureRange chunk (mock Apollo); options unchanged;
    // advance WHEEL_SETTLE_MS; options now contain the new day's points
});
it('re-clamps the scale when the viewport narrows', () => {
    // zoom out at width 1200 to min (1200/168), then width → 300: scale stays ≥ 300/168
    // and the chart redraws at the clamped scale (uses the existing ResizeObserver harness ~line 650)
});
it('resets to the default scale on station change', () => {
    // zoom out, rerender with a different station; options.chart.width === msToPx(span, 15)
});
it('Now button uses a pixel threshold at week view', () => {
    // zoom to 300/168; pan 3 hours (≈5 px): no Now button; pan 1 day (≈43 px): Now button shows
});
it('zoom-out prefetches the wider span without the TideInfo spinner', () => {
    // after settling at week view, the last ensureRange call spans ≥ 7 days + 2×2 days
});
```

- [ ] **Step 2: Run** `npx jest src/components/__tests__/TideChart.test.tsx`. Expected: FAIL on the new and changed tests.
- [ ] **Step 3: Implement TideChart changes; write ADR 0043 and the doc updates.**
- [ ] **Step 4: Full verification**

Run: `npm run lint && npm test && npm run build`
Expected: lint clean, all tests pass (the only changed pre-existing tests are the four approved ones), and the static export builds.

Then, from the repo root: `bash scripts/check-repo-rules.sh`. Expected: passes.

- [ ] **Step 5: Commit** (`web: zoomable tide chart: stretch during gesture, one redraw on settle; ADR 0043 (#32)`). The body lists the four approved test changes.

---

## After all tasks

- Whole-branch review (per subagent-driven-development).
- Push `web/chart-zoom` and open one PR that closes #32. The PR body lists the four changed tests and asks for owner device testing: iOS Safari pinch over the chart vs page, vertical scroll, Mac trackpad pinch in Safari and Chrome, mouse ctrl+wheel. Merging deploys web, so don't merge; ask the owner.
