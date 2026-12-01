# Draggable, Fixed-Scale Tide Chart Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the fixed 48-hour tide chart with a constant-scale (15 px/hour) chart centered on now. You drag it with momentum and accelerating flicks, a "Now" button returns to the current time, and days load per station-day as you scroll.

**Architecture:**
- A wide Highcharts chart (the "strip") covers a ~7-day rendered window. It sits inside a clipped viewport, and a CSS `translate3d` moves it. Highcharts redraws only when data or the window changes.
- All movement logic lives in a DOM-free `PanController`. A thin React hook wires it to pointer, wheel, keyboard, and `requestAnimationFrame`.
- Chart data comes from a per-station-day client cache (`useTideDays`), separate from `TideContext`, which keeps serving only the status card.

**Tech Stack:** Next.js 15 static export, React 18, TypeScript, Apollo Client 3.12, MUI 6 (+ `@mui/icons-material`), Highcharts 12.1 + `highcharts-react-official`, Jest 29 + React Testing Library (jsdom).

**Spec:** `docs/superpowers/specs/2026-11-30-draggable-tide-chart-design.md`

## Global Constraints

- Web only. Do not edit `backend/`, `infra/`, `firmware/`, or `backend/graph/schema.graphql`. Use the existing `TIDE_QUERY` from `web/src/context/TideContext.tsx` unchanged.
- All commands run from `web/`: `npm run lint`, `npm test`, and `npm run build` (in the final task, plus any task that adds imports of new modules).
- Show every time in station-local time, with the offset taken from each point's `localTime` (ADR 0040: `buildOffsetLookup`, `formatStationTime` in `web/src/utils/dateTime.tsx`). Never use the browser's zone for display or day keys.
- API request strings are station wall clock, `YYYY-MM-DDTHH:mm:ss`, with no zone.
- Scale: `PX_PER_HOUR = 15`. Pan bounds: now ± 365 days. Fetch chunks: ≤ 7 station-days. Rendered window: center ± 3.5 days, aligned to station midnights.
- Momentum starting constants:
  - decay 0.95 per 16 ms; stop below 0.02 px/ms; velocity window 100 ms
  - minimum flick speed 0.3 px/ms
  - single-flick cap 2 px/ms; flick boost 1.5×; chain window 300 ms; chained cap 25 px/ms
  - drag threshold 5 px
- The y-axis range only expands, never shrinks, for a station. The y labels are overlaid on the viewport's left edge with `pointer-events: none`.
- `touch-action: pan-y` on the viewport. Ctrl/meta + wheel is never consumed (reserved for zoom, #32).
- `TideChart.test.tsx` may be restructured (owner pre-approved). Every existing DST label/tooltip assertion and the refresh-window assertion must survive with the same inputs and the same expected outputs, moved to the file named in its task. Any other existing test that starts failing: stop and ask the owner.
- jsdom has no `PointerEvent` and no `ResizeObserver`. Production code must guard `ResizeObserver` (fall back to `clientWidth`, then 800). Tests may polyfill `window.PointerEvent` as `class extends MouseEvent` carrying `pointerId`.
- Never commit to `main`. The branch is `web/draggable-tide-chart`. Commit messages end with the session attribution lines.

## Review Focus

1. **Gaps in loaded data must not draw a straight line across the gap.** Two loaded days with an unloaded day between them should show a break, not a diagonal. Owned by Task 6 (null points at gaps), with test `inserts a null point where predictions are more than 1 hour apart`.
2. **A status refresh or incremental load must not unmount the chart or show the card spinner.** A user mid-drag when the 6-hour refresh lands should see no flash. Owned by Task 5 (`keeps the card rendered while a refresh is loading`) and Task 8 (`chart stays mounted when context tideData changes`).
3. **Spring-forward and fall-back days must key correctly.** The chunk boundaries and day keys for a 23-hour and a 25-hour day put every point in its own station day. Owned by Task 1, with test `splitByDay keys DST-day points by their localTime date`.
4. **A fetch error must not hammer the API during a glide.** A failed chunk is not refetched until `RETRY_DELAY_MS` has passed, even if `ensureRange` is called every 200 ms. Owned by Task 4, with test `does not retry an errored day before RETRY_DELAY_MS`.
5. **Switching station mid-glide clears everything.** The new station starts centered on now, following, with an empty cache and a fresh y-range. Owned by Task 4 (`station change clears days`) and Task 8 (`station change recenters and resets y-range`).

---

## File Structure

| File | Responsibility |
|---|---|
| `web/src/utils/chartScale.ts` (create) | Scale constants, time↔px, clamp, y-range and y-ticks, render window |
| `web/src/utils/momentum.ts` (create) | Pure flick physics: velocity estimate, release velocity with boost, glide step, predicted stop |
| `web/src/utils/tideDays.ts` (create) | Station-day keys, day splitting, chunk planning, request bounds, merge |
| `web/src/utils/panController.ts` (create) | DOM-free movement state machine: drag, glide, wheel, keys, recenter, following |
| `web/src/hooks/useTideDays.ts` (create) | Per-day cache with fetching, de-dup, error retry |
| `web/src/hooks/useChartPan.ts` (create) | Wires `PanController` to DOM events and rAF |
| `web/src/components/tideChartOptions.ts` (create) | Pure Highcharts options builder for the strip |
| `web/src/components/YAxisOverlay.tsx` (create) | Pinned y-labels over the viewport's left edge |
| `web/src/components/TideChart.tsx` (rewrite) | Viewport + strip + overlay + Now button, prefetch, re-window |
| `web/src/components/TideInfo.tsx` (modify) | Six-hour status refresh timer moves here; spinner only before first data |
| Tests | `web/src/utils/__tests__/{chartScale,momentum,tideDays,panController}.test.ts`, `web/src/hooks/__tests__/useTideDays.test.tsx`, `web/src/components/__tests__/{tideChartOptions.test.ts,TideInfo.test.tsx,TideChart.test.tsx}` |
| `docs/decisions/0042-draggable-fixed-scale-tide-chart.md` (create), `docs/decisions/README.md`, `docs/decisions/0023-…md`, `web/CLAUDE.md` (modify) | ADR and index updates |

---

### Task 1: Station-day helpers

**Files:**
- Create: `web/src/utils/tideDays.ts`
- Test: `web/src/utils/__tests__/tideDays.test.ts`

**Interfaces:**
- Consumes: `TidePrediction`, `TideExtreme` from `@/context/TideContext`; `OffsetLookup` from `@/utils/dateTime`.
- Produces:
  - `interface DayData { predictions: TidePrediction[]; extremes: TideExtreme[] }`
  - `type DayStatus = 'loading' | 'loaded' | 'error'`
  - `dayKeyOf(localTime: string): string`: the first 10 chars
  - `dayKeyAt(t: number, offsetAt: OffsetLookup): string`: the date of `new Date(t + offsetAt(t) * 1000)` read with UTC getters
  - `addDays(dayKey: string, n: number): string`
  - `dayKeysBetween(startKey: string, endKey: string): string[]`, inclusive
  - `stationMidnightOf(dayKey: string, offsetAt: OffsetLookup): number`: the instant of 00:00 station wall clock. Compute `wall = Date.UTC(y, m - 1, d)`, guess `wall - offsetAt(wall) * 1000`, then refine once with `wall - offsetAt(guess) * 1000`.
  - `splitByDay(predictions: readonly TidePrediction[], extremes: readonly TideExtreme[]): Map<string, DayData>`: keyed by `dayKeyOf(localTime)`, each list sorted by timestamp
  - `completeSeedDays(days: ReadonlyMap<string, DayData>): string[]`: keys strictly between the first and last key
  - `interface Chunk { startKey: string; endKey: string }`, inclusive
  - `planChunks(missingKeys: readonly string[], maxDays?: number /* default 7 */): Chunk[]`
  - `chunkRequest(chunk: Chunk): { startDateTime: string; endDateTime: string }` → `${startKey}T00:00:00`, `${addDays(endKey, 1)}T00:00:00`
  - `mergeDay(a: DayData | undefined, b: DayData): DayData`: union by `timestamp` (b wins), sorted

- [ ] **Step 1: Write failing tests**, including:
  - `dayKeyAt` across a date line: `dayKeyAt(Date.parse('2027-01-10T03:00:00Z'), () => -18000)` → `'2027-01-09'`.
  - `addDays('2027-02-27', 2)` → `'2027-03-01'`. `addDays('2027-01-01', -1)` → `'2026-12-31'`.
  - `stationMidnightOf('2027-03-14', springOffset)` → `Date.parse('2027-03-14T05:00:00Z')` (EST midnight before spring forward). `stationMidnightOf('2027-03-15', springOffset)` → `Date.parse('2027-03-15T04:00:00Z')` (EDT). Use the same `springOffset` helper as the existing TideChart test (`t < 2027-03-14T07:00Z ? -18000 : -14400`).
  - `splitByDay keys DST-day points by their localTime date`: on 2027-03-14 (spring forward), points at local `01:54` and `03:00` both land in `'2027-03-14'`. On 2027-11-07 (fall back), both `01:54` (EDT) and the repeated `01:00` (EST) land in `'2027-11-07'`, sorted by timestamp.
  - `completeSeedDays` over keys `[d1, d2, d3]` → `[d2]`; over one key → `[]`.
  - `planChunks(['2027-01-01','2027-01-02','2027-01-05'])` → two chunks: `01→02` and `05→05`. Ten consecutive days → chunks of 7 and 3. Unsorted input is sorted first.
  - `chunkRequest({startKey:'2027-01-01', endKey:'2027-01-07'})` → `{startDateTime:'2027-01-01T00:00:00', endDateTime:'2027-01-08T00:00:00'}`.
  - `mergeDay` de-duplicates a point present in both inputs (same timestamp) and keeps the result sorted.

- [ ] **Step 2: Run** `npx jest src/utils/__tests__/tideDays.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Date-key arithmetic uses `Date.UTC` and `toISOString().slice(0, 10)` only.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `web: station-day keys, chunk planning, and day merge helpers`.

---

### Task 2: Scale, y-range, and render window utilities

**Files:**
- Create: `web/src/utils/chartScale.ts`
- Test: `web/src/utils/__tests__/chartScale.test.ts`

**Interfaces:**
- Consumes: `OffsetLookup` from `@/utils/dateTime`; `dayKeyAt`, `addDays`, `stationMidnightOf` from Task 1.
- Produces:
  - `PX_PER_HOUR = 15`, `MS_PER_HOUR = 3_600_000`, `MS_PER_DAY = 86_400_000`, `PAN_LIMIT_MS = 365 * MS_PER_DAY`, `RENDER_HALF_SPAN_MS = 3.5 * MS_PER_DAY`
  - `msToPx(ms: number): number`, `pxToMs(px: number): number`
  - `stripTranslateX(stripStartTime: number, centerTime: number, viewportWidth: number): number` = `viewportWidth / 2 - msToPx(centerTime - stripStartTime)`
  - `clampCenter(centerTime: number, now: number): number`, clamped to `[now - PAN_LIMIT_MS, now + PAN_LIMIT_MS]`
  - `interface YRange { min: number; max: number }`
  - `computeYRange(prev: YRange | null, heights: readonly number[]): YRange | null`
  - `yTicks(range: YRange): number[]`
  - `interface RenderWindow { startTime: number; endTime: number }`
  - `renderWindowFor(centerTime: number, offsetAt: OffsetLookup): RenderWindow`
  - `needsRewindow(win: RenderWindow, centerTime: number, viewportWidth: number): boolean`

- [ ] **Step 1: Write failing tests** in `chartScale.test.ts`:

```ts
it('maps 1 hour to 15 px and back', () => {
  expect(msToPx(MS_PER_HOUR)).toBe(15);
  expect(pxToMs(15)).toBe(MS_PER_HOUR);
});
it('puts centerTime at the viewport center', () => {
  // strip starts 10 h before center, viewport 300 px → strip shifted left by 150-150 = 0
  expect(stripTranslateX(0, 10 * MS_PER_HOUR, 300)).toBe(150 - 150);
  expect(stripTranslateX(0, 0, 300)).toBe(150);
});
it('clamps center to now ± 365 days', () => {
  expect(clampCenter(10 + PAN_LIMIT_MS + 5, 10)).toBe(10 + PAN_LIMIT_MS);
  expect(clampCenter(10 - PAN_LIMIT_MS - 5, 10)).toBe(10 - PAN_LIMIT_MS);
});
it('pads and rounds to whole feet for ranges ≥ 3 ft', () => {
  expect(computeYRange(null, [0.3, 9.1])).toEqual({ min: -1, max: 10 });
});
it('rounds to half feet for small ranges', () => {
  expect(computeYRange(null, [1.2, 2.0])).toEqual({ min: 1.0, max: 2.5 });
});
it('only expands', () => {
  expect(computeYRange({ min: -1, max: 10 }, [-2, 5])).toEqual({ min: -3, max: 10 });
  expect(computeYRange({ min: -1, max: 10 }, [2, 3])).toEqual({ min: -1, max: 10 });
  expect(computeYRange({ min: -1, max: 10 }, [])).toEqual({ min: -1, max: 10 });
  expect(computeYRange(null, [])).toBeNull();
});
it('yTicks picks a step by span and stays inside the range', () => {
  expect(yTicks({ min: 1, max: 2.5 })).toEqual([1, 1.5, 2, 2.5]);
  expect(yTicks({ min: -1, max: 6 })).toEqual([-1, 0, 1, 2, 3, 4, 5, 6]);
  expect(yTicks({ min: -3, max: 10 })).toEqual([-2, 0, 2, 4, 6, 8, 10]);
});
```

- [ ] **Step 2: Run** `npx jest src/utils/__tests__/chartScale.test.ts`. Expected: FAIL (module not found).

- [ ] **Step 3: Implement** the constants, `msToPx`, `pxToMs`, `stripTranslateX`, `clampCenter`, `computeYRange`, and `yTicks`.
  - `computeYRange`:
    - `lo`/`hi` = min/max of the heights
    - `pad = 0.1 * (hi - lo) || 0.5`
    - `step = hi - lo < 3 ? 0.5 : 1`
    - `min = floor((lo - pad) / step) * step`, `max = ceil((hi + pad) / step) * step`
    - union with `prev`
  - `yTicks`:
    - step: `0.5` if span ≤ 3, `1` if ≤ 8, `2` if ≤ 16, else `5`
    - ticks run from `ceil(min / step) * step` to `max` inclusive
    - round each tick to 2 decimals to avoid float drift

- [ ] **Step 4: Run** the same command. Expected: PASS.

- [ ] **Step 5: Add the window tests and implement them.**

```ts
const est = () => -18000;
it('render window is center ± 3.5 days widened to station midnights', () => {
  const center = Date.parse('2027-01-10T17:00:00Z'); // 12:00 EST
  const w = renderWindowFor(center, est);
  // center − 3.5 d = Jan 7 00:00 EST → that day's midnight
  expect(w.startTime).toBe(Date.parse('2027-01-07T05:00:00Z'));
  // center + 3.5 d = Jan 14 00:00 EST, which falls on Jan 14 → window ends at the start of Jan 15
  expect(w.endTime).toBe(Date.parse('2027-01-15T05:00:00Z'));
});
it('needs a re-window within 1.5 viewport widths of an edge', () => {
  const w = { startTime: 0, endTime: 100 * MS_PER_HOUR };
  // viewport 300 px = 20 h; margin = 1.5 × 300 px = 30 h
  expect(needsRewindow(w, 50 * MS_PER_HOUR, 300)).toBe(false);
  expect(needsRewindow(w, 29 * MS_PER_HOUR, 300)).toBe(true);
  expect(needsRewindow(w, 71 * MS_PER_HOUR, 300)).toBe(true);
});
```

  - `renderWindowFor`: `startTime = stationMidnightOf(dayKeyAt(center - RENDER_HALF_SPAN_MS))`. `endTime` = the midnight that starts the day *after* `dayKeyAt(center + RENDER_HALF_SPAN_MS)`.
  - `needsRewindow`: true when `center - pxToMs(1.5 * viewportWidth) < startTime`, or `center + pxToMs(1.5 * viewportWidth) > endTime`.

  Run the tests. Expected: PASS.

- [ ] **Step 6: Commit** `web: chart scale, y-range, and render-window utilities`.

---

### Task 3: Momentum physics

**Files:**
- Create: `web/src/utils/momentum.ts`
- Test: `web/src/utils/__tests__/momentum.test.ts`

**Interfaces:**
- Produces:
  - Constants:
    - `VELOCITY_WINDOW_MS = 100`, `DECAY_PER_16MS = 0.95`
    - `MIN_SPEED_PX_PER_MS = 0.02`, `FLICK_MIN_SPEED_PX_PER_MS = 0.3`
    - `SINGLE_FLICK_MAX_PX_PER_MS = 2`, `FLICK_BOOST = 1.5`
    - `FLICK_CHAIN_WINDOW_MS = 300`, `MAX_SPEED_PX_PER_MS = 25`
  - `interface Sample { t: number; x: number }`: `t` in ms (performance clock), `x` in clientX px
  - `estimateVelocity(samples: readonly Sample[]): number`: px/ms. Positive means the finger moves right. Uses only samples within `VELOCITY_WINDOW_MS` of the last sample. Returns 0 with fewer than 2 samples.
  - `interface PriorGlide { velocity: number; endedAt: number }`
  - `releaseVelocity(fingerVelocity: number, prior: PriorGlide | null, now: number): number`
  - `stepGlide(velocity: number, dtMs: number): { velocity: number; dx: number; done: boolean }`
  - `predictStopDistance(velocity: number): number`: signed px

- [ ] **Step 1: Write failing tests:**

```ts
it('estimates velocity from the last 100 ms only', () => {
  const s = [{ t: 0, x: 0 }, { t: 500, x: 0 }, { t: 550, x: 50 }, { t: 600, x: 100 }];
  expect(estimateVelocity(s)).toBeCloseTo(1); // 100 px over 100 ms
  expect(estimateVelocity([{ t: 0, x: 0 }])).toBe(0);
});
it('a slow release does not glide', () => {
  expect(releaseVelocity(0.2, null, 0)).toBe(0);
});
it('a single flick from rest is capped at native speed', () => {
  expect(releaseVelocity(1, null, 0)).toBe(1);
  expect(releaseVelocity(5, null, 0)).toBe(2);
  expect(releaseVelocity(-5, null, 0)).toBe(-2);
});
it('a same-direction flick within the chain window adds boosted prior velocity', () => {
  expect(releaseVelocity(1.5, { velocity: 2, endedAt: 1000 }, 1200)).toBeCloseTo(4.5);
});
it('opposite direction or a stale prior glide resets to native', () => {
  expect(releaseVelocity(-1.5, { velocity: 2, endedAt: 1000 }, 1100)).toBe(-1.5);
  expect(releaseVelocity(1.5, { velocity: 2, endedAt: 1000 }, 1400)).toBe(1.5);
});
it('chained velocity is capped', () => {
  expect(releaseVelocity(2, { velocity: 20, endedAt: 0 }, 100)).toBe(25);
});
it('glide steps are frame-rate independent', () => {
  const a1 = stepGlide(2, 16); const a2 = stepGlide(a1.velocity, 16);
  const b = stepGlide(2, 32);
  expect(a1.dx + a2.dx).toBeCloseTo(b.dx, 9);
  expect(a2.velocity).toBeCloseTo(b.velocity, 9);
});
it('glide stops below the minimum speed', () => {
  expect(stepGlide(0.021, 16).done).toBe(true);
});
it('predicted stop matches the summed glide within 1%', () => {
  let v = 10, total = 0, r;
  do { r = stepGlide(v, 4); total += r.dx; v = r.velocity; } while (!r.done);
  expect(Math.abs(total - predictStopDistance(10)) / predictStopDistance(10)).toBeLessThan(0.01);
  expect(predictStopDistance(-2)).toBeCloseTo(-predictStopDistance(2));
});
```

- [ ] **Step 2: Run** `npx jest src/utils/__tests__/momentum.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.**
  - Continuous exponential decay: `tau = 16 / -ln(DECAY_PER_16MS)`, `f = DECAY_PER_16MS ** (dt / 16)`.
  - `stepGlide`: `dx = v * tau * (1 - f)`, `velocity = v * f`, `done = |velocity| < MIN_SPEED_PX_PER_MS`.
  - `predictStopDistance(v)` = `v * tau`.
  - `releaseVelocity`:
    - Return 0 if `|finger| < FLICK_MIN_SPEED_PX_PER_MS`.
    - Otherwise, `base` = finger velocity clamped to ±`SINGLE_FLICK_MAX_PX_PER_MS`.
    - If `prior` has the same sign and `now - prior.endedAt <= FLICK_CHAIN_WINDOW_MS`, add `prior.velocity * FLICK_BOOST`.
    - Clamp the result to ±`MAX_SPEED_PX_PER_MS`.

- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `web: momentum physics with accelerating flicks`.

---

### Task 4: `useTideDays` per-day cache hook

**Files:**
- Create: `web/src/hooks/useTideDays.ts`
- Test: `web/src/hooks/__tests__/useTideDays.test.tsx`

**Interfaces:**
- Consumes: Task 1 helpers; `TIDE_QUERY` and `TideData` from `@/context/TideContext`; `buildOffsetLookup` from `@/utils/dateTime`; `useApolloClient` from `@apollo/client`.
- Produces:
  - `RETRY_DELAY_MS = 10_000`
  - `interface TideDays`:
    - `version: number`: increments whenever days or status change
    - `status: ReadonlyMap<string, DayStatus>`
    - `offsetAt: OffsetLookup`: built from all loaded points, with fallback `seed?.timeZoneOffsetSeconds ?? 0`
    - `ensureRange(startTime: number, endTime: number): void`
    - `pointsBetween(startTime: number, endTime: number): DayData`: merged and sorted, filtered to `[startTime, endTime]`
    - `allHeights(): number[]`
  - `useTideDays(stationId: string | null, seed: TideData | null): TideDays`

Behavior:
- **Seed.** Whenever `seed` changes for the current station, merge `splitByDay(seed.predictions ?? [], seed.extremes ?? [])` into the cache, and mark `completeSeedDays` as `loaded`. Partial seed days keep their points but stay un-`loaded`, so `ensureRange` fetches them in full.
- **`ensureRange`.**
  - Compute the day keys covering `[startTime, endTime]` with `dayKeyAt`.
  - Treat a key as missing when it has no status, or when its status is `error` and the error is older than `RETRY_DELAY_MS`.
  - Run `planChunks` on the missing keys, mark them `loading`, and call `client.query({ query: TIDE_QUERY, variables: { stationId, ...chunkRequest(c) }, fetchPolicy: 'no-cache' })`.
  - On success, merge `splitByDay` of the response and mark every key in the chunk `loaded`, even if a key had no points.
  - On failure, mark the chunk's keys `error` with a timestamp.
  - Ignore responses for a station that is no longer current.
- **Station change.** Clear days, status, and errors; bump `version`.
- Keep the cache in refs and bump a `version` state to re-render. Do not copy the maps on each update.

- [ ] **Step 1: Write failing tests.** Render with `renderHook` inside `<ApolloProvider client={fakeClient as unknown as ApolloClient<unknown>}>`, where `fakeClient = { query: jest.fn() }`. Build seed data with a fixture helper like the one in the existing TideChart test. Tests:
  - `seeds from context data without fetching`: noon-to-noon seed over 3 keys → middle key `loaded`, edges not; `query` not called.
  - `ensureRange fetches only missing days in ≤7-day chunks`: ensure 10 days ahead → `query` called twice. The first call's variables are `startDateTime: '<d>T00:00:00'` and `endDateTime: '<d+7>T00:00:00'`.
  - `does not refetch days that are loading or loaded`: call `ensureRange` twice in a row → no extra calls.
  - `marks fetched days loaded and exposes their points via pointsBetween`.
  - `does not retry an errored day before RETRY_DELAY_MS`: the query rejects. Calling `ensureRange` again at +5 s makes no call; at +11 s (fake timers / `jest.setSystemTime`) it calls again.
  - `station change clears days`: rerender with a new `stationId` → `pointsBetween` is empty, `status.size === 0`.
  - `ignores a response that arrives after a station change`.
- [ ] **Step 2: Run** `npx jest src/hooks`. Expected: FAIL.
- [ ] **Step 3: Implement** `useTideDays`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `web: per-station-day tide cache hook with chunked fetching`.

---

### Task 5: Move the six-hour status refresh into `TideInfo`

**Files:**
- Modify: `web/src/components/TideInfo.tsx`
- Modify: `web/src/components/TideChart.tsx`: delete only the refresh timer `useEffect` and its `getStationDayBounds` import. Keep the current-time-per-minute `setInterval`; Task 8 rewrites the rest.
- Create: `web/src/components/__tests__/TideInfo.test.tsx`
- Modify: `web/src/components/__tests__/TideChart.test.tsx`: move the `describe('refresh window')` block out

**Interfaces:**
- Consumes: `useTideContext`, `buildOffsetLookup`, `getStationDayBounds`.
- Produces: no new exports. `TideInfo` keeps the props `{ stationId, timeZoneOffsetSeconds }`.

- [ ] **Step 1: Move the test.** Cut `describe('refresh window') → it('uses the offset from the data, not the fallback')` into `TideInfo.test.tsx`. Keep it the same:
  - Same fake-time setup and same `mockTideData`: `timeZoneOffsetSeconds: 36000`, predictions `2027-03-15T15:00Z…23:00Z` at `-14400`.
  - Same expected call: `'8443970', '2027-03-14T12:00:00', '2027-03-16T12:00:00'`.

  Render `<TideInfo stationId="8443970" timeZoneOffsetSeconds={36000} />`. Mock `@/components/TideChart` to render null. Mock `@/context/TideContext` to return `{ tideData, loading: false, error: null, fetchTideData }`. Assert with `toHaveBeenLastCalledWith`, because the mount fetch also calls the mock. Add:
  - `keeps the card rendered while a refresh is loading`: with `loading: true` and `tideData` set, the "Current Tide Status" text is present and no `progressbar` role is.
  - `shows the spinner before the first data`: with `loading: true` and `tideData: null`, there is a `progressbar`.
- [ ] **Step 2: Run** `npx jest src/components`. Expected: the new TideInfo refresh test FAILS (the timer is still in TideChart), and the TideChart DST tests still PASS.
- [ ] **Step 3: Implement.**
  - Move the per-minute check and the six-hour boundary check (browser `getHours()`, as today) into a `useEffect` in `TideInfo`.
  - It calls `fetchTideData(tideData.nearestStation, …getStationDayBounds(now, offsetAt(now)))` with `offsetAt = buildOffsetLookup([...predictions, ...extremes], tideData.timeZoneOffsetSeconds)`.
  - Drop the `console.log`.
  - Render the spinner only when `!tideData`. Render the error card only when `error && !tideData`.
- [ ] **Step 4: Run** `npx jest src/components`. Expected: PASS.
- [ ] **Step 5: Commit** `web: six-hour status refresh lives in TideInfo; no spinner over loaded data`. In the commit body, note the moved test.

---

### Task 6: Strip options builder

**Files:**
- Create: `web/src/components/tideChartOptions.ts`
- Create: `web/src/components/__tests__/tideChartOptions.test.ts`
- Modify: `web/src/components/__tests__/TideChart.test.tsx`: move the four DST tests out

**Interfaces:**
- Consumes: `msToPx`, `YRange`, `yTicks`, `RenderWindow` (Task 2); `DayData` (Task 1); `formatStationTime`, `OffsetLookup`.
- Produces:
  - `CHART_HEIGHT = 300`
  - `PLOT_MARGIN = { top: 16, right: 0, bottom: 56, left: 0 }`
  - `plotYFor(value: number, range: YRange): number`: px from the chart top, `PLOT_MARGIN.top + (range.max - value) / (range.max - range.min) * (CHART_HEIGHT - PLOT_MARGIN.top - PLOT_MARGIN.bottom)`
  - `formatDayLabel(t: number, offsetAt: OffsetLookup): string`, e.g. `"Tue Dec 1"`: `en-US`, `timeZone: 'UTC'` on the shifted instant
  - `interface StripOptionsInput { data: DayData; window: RenderWindow; yRange: YRange; offsetAt: OffsetLookup; now: number; dayStarts: number[] /* station-midnight instants inside the window */; isDragging: () => boolean }`
  - `buildStripOptions(input: StripOptionsInput): Highcharts.Options`

Option requirements:
- **`chart`:**
  - `width = msToPx(window.endTime - window.startTime)`, `height: CHART_HEIGHT`, margins from `PLOT_MARGIN`
  - `animation: false`, `reflow: false`, `panning: { enabled: false }`, `zooming: { type: undefined }`
  - keep the `render` event that removes `custom-crosshair`
- **No title.** `credits` and `accessibility` as today.
- **`xAxis`:**
  - `min`/`max` = window, `tickInterval: 6 * MS_PER_HOUR`
  - labels use `formatStationTime(v, offsetAt(v))`
  - `plotLines`:
    - now: id `now-line`, `#FF4444`, width 2, label `Now`
    - one per `dayStarts` entry: id `day-<t>`, color `#BDBDBD`, width 1, label `formatDayLabel(t)`, positioned at the bottom with `verticalAlign: 'bottom'`, `y: -4`, `rotation: 0`
- **`yAxis`:** `min`/`max` from `yRange`, `tickPositions: yTicks(yRange)`, `labels.enabled: false`, `title.text: undefined`, `gridLineWidth: 1`.
- **`tooltip`:** keep today's `formatter` and `positioner` logic (nearest extreme within 15 min, using `data.extremes`), plus `followTouchMove: false`.
- **`plotOptions.series`:** `animation: false`; keep today's `mouseOver` crosshair behavior.
- **While `isDragging()` is true:** the `mouseOver` handler returns without adding a plot line, so there's no redraw mid-drag, and the tooltip `formatter` returns `false`, so no tooltip shows.
- **Series data:**
  - Merge predictions and extremes as today, with extreme markers.
  - **Insert `{ x: midpoint, y: null }` wherever consecutive points are more than 1 hour apart**, and set `connectNulls: false`.

- [ ] **Step 1: Move the four DST tests** into `tideChartOptions.test.ts`:
  - `axis labels switch from EST to EDT with no 02:xx`
  - `extreme tooltip uses the post-change offset`
  - `curve tooltip uses the post-change offset`
  - `fall-back day keeps the repeated 01:xx hour in order`

  Use the same fixtures, the same inputs, and the same expected strings. Build options with `buildStripOptions({ data: { predictions, extremes }, window, yRange: { min: 0, max: 10 }, offsetAt: buildOffsetLookup([...], fallback), now, dayStarts: [], isDragging: () => false })` instead of rendering. Call the formatters exactly as the old tests did (`options.xAxis.labels.formatter.call({ value })`, `options.tooltip.formatter.call({ x, y })`). Add tests:
  - `strip width is 15 px per hour of window`: a 48 h window → `chart.width === 720`.
  - `inserts a null point where predictions are more than 1 hour apart`.
  - `y-axis uses the fixed range and shared ticks with labels hidden`.
  - `adds a labeled plot line per day start and a Now line`: day label `'Sun Mar 14'` for `stationMidnightOf('2027-03-14')`.
  - `plotYFor maps max to the plot top and min to the plot bottom`: 16 and 244.
  - `no tooltip or crosshair while dragging`: with `isDragging: () => true`, the formatter returns `false`, and `mouseOver` doesn't call `addPlotLine` (pass a stub chart).
- [ ] **Step 2: Run** `npx jest src/components/__tests__/tideChartOptions.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `buildStripOptions`. Lift the tooltip, positioner, and mouseOver code from today's `TideChart.tsx`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `web: pure Highcharts options builder for the scrolling strip`. In the commit body, note which tests moved here.

---

### Task 7: `PanController` and `useChartPan`

**Files:**
- Create: `web/src/utils/panController.ts`, `web/src/hooks/useChartPan.ts`
- Test: `web/src/utils/__tests__/panController.test.ts`

**Interfaces:**
- Consumes: Task 2 (`pxToMs`, `clampCenter`, `MS_PER_HOUR`, `MS_PER_DAY`); Task 3 (all of it).
- Produces:
  - `DRAG_THRESHOLD_PX = 5`, `KEY_PAN_MS = 3 * MS_PER_HOUR`, `KEY_ANIM_MS = 250`, `RECENTER_ANIM_MS = 400`, `RECENTER_JUMP_THRESHOLD_MS = MS_PER_DAY`, `RECENTER_JUMP_TO_MS = 6 * MS_PER_HOUR`
  - `interface PanClock { wallNow(): number; frameNow(): number; requestFrame(cb: (t: number) => void): number; cancelFrame(id: number): void }`
  - `interface PanCallbacks`:
    - `onMove(center: number): void`: every frame or move
    - `onSettle(center: number): void`: movement fully stopped
    - `onGlideTarget(stopCenter: number): void`: when a glide starts or is boosted
    - `onDragStart(): void`
    - `onFollowingChange(following: boolean): void`
  - `class PanController`:
    - `constructor(initialCenter: number, cb: PanCallbacks, clock: PanClock)`
    - `readonly center: number`, `readonly following: boolean` (starts `true`)
    - `pointerDown(x: number): void`
    - `pointerMove(x: number): boolean`: returns true once past the drag threshold
    - `pointerUp(x: number): void`, `pointerCancel(): void`
    - `wheel(deltaX: number, deltaY: number, mods: { shift: boolean; ctrl: boolean; meta: boolean }): boolean`: true means consumed, so the caller calls `preventDefault`
    - `key(key: string): boolean`: true means handled
    - `recenter(): void`, `followTo(now: number): void`, `dispose(): void`
  - `PanController.isDragging(): boolean`: true from the threshold crossing until pointer up or cancel
  - `useChartPan(viewportRef: RefObject<HTMLElement | null>, resetKey: string | null, cb: PanCallbacks): { controller: PanController; following: boolean }`: creates the controller centered on `Date.now()`, and recreates it (disposing the old one) when `resetKey` changes. It reads `cb` through a ref, so new callback closures never recreate the controller.

Behavior:
- Dragging the finger right by `dx` px moves `center` back by `pxToMs(dx)`.
- Every center change is clamped with `clampCenter(…, clock.wallNow())`. Hitting the bound ends a glide and calls `onSettle`.
- `pointerDown`:
  - Stops any glide or animation and records `PriorGlide { velocity, endedAt: frameNow() }` if one was running.
  - Starts sampling.
  - Movement before the threshold doesn't move the chart. Once past the threshold, call `onDragStart` once, set following to `false`, and apply the full offset from the down point.
- `pointerUp`:
  - Compute `releaseVelocity(estimateVelocity(samples), prior, frameNow())`.
  - If the result is non-zero, call `onGlideTarget(center - pxToMs(predictStopDistance(v)))` and run rAF steps with `stepGlide`, calling `onMove` each frame and `onSettle` at the end.
  - Otherwise call `onSettle`. A tap (never past the threshold) calls nothing.
- `wheel`:
  - Return false for `ctrl || meta`.
  - Pan by `deltaX`, or by `deltaY` when `shift`. Positive delta moves forward in time.
  - Return false for pure vertical scrolling without shift.
  - Each consumed wheel event sets following to `false`, calls `onMove`, and debounces `onSettle` by 150 ms (use `setTimeout`).
- `key`:
  - `ArrowLeft` / `ArrowRight` animate the center ∓/± `KEY_PAN_MS` over `KEY_ANIM_MS` with ease-out cubic, and set following to `false`.
  - `Home` → `recenter()`.
  - Anything else returns false.
- `recenter`:
  - If `|now - center| > RECENTER_JUMP_THRESHOLD_MS`, first set `center = now ∓ RECENTER_JUMP_TO_MS` (same side), with no animation.
  - Then animate to `now` over `RECENTER_ANIM_MS` with ease-out cubic.
  - Set following to `true`; `onSettle` runs at the end.
- `followTo(now)`: if following and idle, set `center = now`, call `onMove`, then `onSettle`.
- `useChartPan`:
  - Builds the controller per `resetKey`, with a clock from `Date.now`, `performance.now`, and `requestAnimationFrame`.
  - Attaches `pointerdown`/`move`/`up`/`cancel` to the viewport with native listeners. Calls `setPointerCapture` when `pointerMove` first returns true.
  - Attaches `wheel` with `{ passive: false }` and calls `preventDefault` when consumed.
  - Attaches `keydown` and calls `preventDefault` when handled.
  - Mirrors `following` into React state through `onFollowingChange`.
  - Disposes on unmount.

- [ ] **Step 1: Write failing tests.** Use a fake `PanClock` whose `requestFrame` pushes callbacks into a queue, plus a `flushFrames(ms, stepMs = 16)` helper that advances `frameNow` and runs them. Use jest fake timers for the wheel debounce. Tests:
  - `drag right moves center back in time by 1 h per 15 px`: down 100, move 104 → no `onMove`, returns false; move 130 → returns true, `onDragStart` once, `center === start - 2 * MS_PER_HOUR`, following false.
  - `slow release settles without gliding`.
  - `fast release glides, reports the predicted stop, and settles where predicted (±2%, since the minimum-speed cutoff trims the tail)`.
  - `second same-direction flick during a glide travels farther than the first`: compare the total distances.
  - `pointerDown stops a glide`.
  - `glide stops at the pan bound`.
  - `horizontal wheel pans forward and is consumed; vertical wheel and ctrl-wheel are not; shift+vertical pans`.
  - `wheel settles 150 ms after the last event`.
  - `ArrowRight animates +3 h; Home recenters and restores following`.
  - `recenter from 10 days away jumps to 6 h away first, then animates` (first `onMove` center = now − 6 h for a past position).
  - `followTo moves center only while following and idle`.
  - `a tap calls neither onDragStart nor onSettle`.
- [ ] **Step 2: Run** `npx jest src/utils/__tests__/panController.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `PanController`, then `useChartPan`. The hook is exercised through Task 8's component tests.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `web: pan controller with momentum, accelerating flicks, wheel, keys, recenter`.

---

### Task 8: Assemble `TideChart` (viewport, strip, overlay, Now button)

**Files:**
- Rewrite: `web/src/components/TideChart.tsx`
- Create: `web/src/components/YAxisOverlay.tsx`
- Rewrite: `web/src/components/__tests__/TideChart.test.tsx`. By now it has no tests left from the original file (moved in Tasks 5 and 6).

**Interfaces:**
- Consumes: everything above. `useTideContext().tideData` is the seed and the station (`tideData.nearestStation`).
- Produces:
  - `TideChart` (default export, no props)
  - `YAxisOverlay({ range }: { range: YRange })`: absolutely positioned at the left of the viewport. One label per `yTicks(range)` at `top: plotYFor(v, range)` (centered vertically). Top label suffixed with ` ft`. Translucent background (`rgba(255,255,255,0.75)` in light mode, the theme paper color with alpha in dark mode), `pointer-events: none`, `fontSize: 12px`.

Behavior:
- **Layout:**
  - Viewport `Box`: `position: relative; overflow: hidden; height: CHART_HEIGHT; touch-action: pan-y; cursor: grab` (`grabbing` while dragging). `tabIndex={0}`, `role="region"`, `aria-label="Tide chart. Drag or use arrow keys to move through time; Home returns to now."`, `data-testid="tide-viewport"`.
  - Inside: the strip wrapper (`data-testid="tide-strip"`, `position: absolute; left: 0; top: 0; will-change: transform`) holding `HighchartsReact` with a `ref`, then `YAxisOverlay`.
  - "Now" button (MUI `Button` size small, `MyLocation` icon from `@mui/icons-material`, text `Now`) in the bottom-right below the viewport.
- **Viewport width:** `ResizeObserver` when present, else `clientWidth || 800`.
- **Movement.** The `onMove` callback writes `strip.style.transform = translate3d(${stripTranslateX(window.startTime, center, width)}px,0,0)` directly, with no React state. On each move it also:
  - calls `ensureRange(center - span/2 - 2 days, center + span/2 + 2 days)` (with `span = pxToMs(width)`), throttled to once per 200 ms, but **not while a glide is running**
  - calls `setWindow(renderWindowFor(center, offsetAt))` when `needsRewindow`
- **Glide and settle:**
  - `onGlideTarget(stop)`: `ensureRange` around `stop` (same padding).
  - `onSettle(center)`: `ensureRange` around `center`, the re-window check, and `setShowNow(|center - now| > MS_PER_HOUR)`.
- **No jump on redraw.** In a `useLayoutEffect` on `[window, width]`, re-apply the transform from `controller.center`.
- **Data and y-range:**
  - `data = useMemo(() => pointsBetween(window), [version, window])`
  - `yRange` state updated with `computeYRange(prev, allHeights())` on `version` change
  - `dayStarts` = `stationMidnightOf` for each key in the window
  - `options = useMemo(buildStripOptions(...))`
  - Show nothing until `yRange` is non-null.
- **Error days:** for each day in the window with status `error`, render a small absolutely positioned caption `Couldn't load tides` inside the strip at that day's x (`msToPx(midnight - window.startTime)`).
- **Time:** a `now` state updates every 60 s and calls `controller.followTo(now)`. The `Now` plot line uses it.
- **`onDragStart`:** `chartRef.current?.chart.tooltip.hide(0)` and `xAxis[0].removePlotLine('custom-crosshair')`.
- `buildStripOptions` gets `isDragging: () => controller.isDragging()`.
- **Station change** (`tideData.nearestStation` changes):
  - `useChartPan`'s `resetKey` is the station, so the controller is recreated centered on `Date.now()`, following
  - reset `yRange` to null
  - reset the window

- [ ] **Step 1: Write failing tests.**
  - Mock `highcharts-react-official` to capture `options` and render a `<div data-testid="hc" />`.
  - Mock `@/context/TideContext` (`useTideContext`), keeping the real `TIDE_QUERY` via `jest.requireActual`.
  - Wrap renders in `ApolloProvider` with a fake client whose `query` resolves to `{ data: { tides: <fixture> } }`.
  - Polyfill `window.PointerEvent` when it's missing.
  - Freeze time with `jest.useFakeTimers().setSystemTime(...)`. jsdom's rAF follows fake timers.

  Tests:
  - `strip width is 15 px/hour over a ~7-day window aligned to station midnights`: `options.chart.width === msToPx(window span)`. The span is 7 or 8 station days.
  - `centers now in the viewport`: with `clientWidth` mocked to 300, the strip transform's x equals `stripTranslateX(window.startTime, now, 300)`.
  - `horizontal wheel pans the strip and calls preventDefault; vertical wheel does not`: use `fireEvent.wheel` and check `event.defaultPrevented` via a returned boolean from `fireEvent`.
  - `ArrowRight then settle shows the Now button; clicking it hides it after the animation`.
  - `pointer drag moves the strip`: pointerdown 200 → pointermove 260 → the transform x increases by 60.
  - `chart stays mounted when context tideData changes`: rerender with a new seed object for the same station → the same `hc` element is in the document, with no remount (check the element reference).
  - `station change recenters and resets y-range`: rerender with a new `nearestStation` → the transform is back to centered-on-now, and `query` is called for the new station only after `ensureRange`.
  - `renders the y-axis overlay labels from the fixed range`: the top label ends with ` ft`.
  - `shows "Couldn't load tides" for an errored day`: the fake `query` rejects for a far-future chunk reached by wheel panning.
- [ ] **Step 2: Run** `npx jest src/components/__tests__/TideChart.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** `YAxisOverlay` and the new `TideChart`.
- [ ] **Step 4: Run** `npm test` (whole suite). Expected: PASS. Then `npm run lint`: no errors. Then `npm run build`: succeeds.
- [ ] **Step 5: Manual smoke test.** Run `npm run dev -- -H 0.0.0.0`, open http://localhost:3000, and check:
  - drag, flick, double-flick, and the Now button
  - horizontal trackpad swipe
  - vertical page scroll over the chart, using Chrome devtools mobile emulation

  Report what was observed. The owner does the real-phone check.
- [ ] **Step 6: Commit** `web: draggable fixed-scale tide chart with momentum and infinite loading`.

---

### Task 9: Decision record and docs

**Files:**
- Create: `docs/decisions/0042-draggable-fixed-scale-tide-chart.md`
- Modify: `docs/decisions/README.md` (index), `docs/decisions/0023-tide-chart-live-now-marker.md` (add an "Amended by 0042" note under Status), `web/CLAUDE.md` (Key decisions list; `src/hooks/` row in the directory map)

- [ ] **Step 1: Write ADR 0042.** Match the existing ADR format (Status, Date 2026-11-30, Context, Decision, Alternatives rejected, Consequences, Platforms: web). Decisions to record:
  - 15 px/hour constant scale
  - sliding Highcharts strip (approach A) with the overlaid y-axis
  - accelerating flicks
  - per-station-day client cache separate from `TideContext`
  - ±3.5-day rendered window
  - expand-only y-range
  - ctrl/meta-wheel reserved for zoom
  - the six-hour refresh now only refreshes the status card

  Alternatives: B (`setExtremes` per frame) and C (custom canvas, deferred pending device testing). Follow-ups: #32, #33.
- [ ] **Step 2: Update the index, 0023, and `web/CLAUDE.md`.**
- [ ] **Step 3: Verify.** Run `bash scripts/check-repo-rules.sh` from the repo root. Expected: passes. Run `cd web && npm run lint && npm test`. Expected: passes.
- [ ] **Step 4: Commit** `docs: ADR 0042 for the draggable fixed-scale tide chart`.
