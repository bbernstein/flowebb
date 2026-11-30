# Issue #22: Chart DST Labels Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The tide chart labels every time with the station offset that applies at that instant, so labels are correct across a DST change.

**Architecture:** Web only. Each prediction and extreme has a `localTime` (station wall clock, no zone) and a `timestamp` (UTC ms), and their difference is that point's exact offset. A nearest-point lookup built from those offsets replaces the single `tideData.timeZoneOffsetSeconds` in `TideChart.tsx`. The formatters also stop depending on the browser's own DST.

**Tech Stack:** Next.js 15, React 18, TypeScript, Highcharts 12, Jest + React Testing Library.

**Spec:** `docs/superpowers/specs/2026-11-30-issue-22-chart-dst-labels-design.md`

## Global Constraints

- No change under `backend/`, and no change to `backend/graph/schema.graphql` or the GraphQL queries in `web/src/context/`.
- Keep the existing exported signatures in `web/src/utils/dateTime.tsx` unchanged (`formatTime`, `formatStationTime`, `formatStationDateTime`, `getStationDayBounds`, `formatDisplayTime`, `formatDisplayDateTime`).
- Tick positions stay as Highcharts places them. Only label text changes.
- If an existing test fails, stop and ask the owner. Do not edit the test.
- Run from `web/`: `npm run lint` and `npm test` must pass before each commit.
- Commit to branch `fix/issue-22-chart-dst-labels`, never `main`.

## Review Focus

1. **Browser in a DST zone on its own transition day.** `formatTimeWithTimezone` adds `date.getTimezoneOffset()` and then formats in the browser zone. If the shifted instant crosses the browser's DST change, the label is an hour off even with the right station offset. A reasonable person expects the station label to be the same whatever the browser's zone. Task 1 pins this with a child-process TZ test.
2. **`localTime` missing, empty or malformed** (old cached responses, bad data). The lookup must skip those points and fall back to `timeZoneOffsetSeconds`, never `NaN`. Task 1 pins this.
3. **Half-hour and positive offsets** (for example +05:30). The offset must not round to hours. Task 1 pins this.
4. **Hover exactly on the transition instant, or ticks outside the data range** (Highcharts pads the axis). Use the nearest point's offset, clamped to the first or last point. Task 1 pins this.
5. **Fall-back day, where 01:xx happens twice.** Labels must follow the instants, EDT 01:54 then EST 01:00, and must not collapse them. Task 2 pins this.

---

### Task 1: Offset utilities and browser-zone-independent formatting

**Files:**
- Modify: `web/src/utils/dateTime.tsx`
- Test: `web/src/utils/__tests__/dateTime.test.ts`

**Interfaces:**
- Produces:
  - `export const offsetFromLocalTime = (localTime: string, timestamp: number): number | null`, in seconds.
  - `export type OffsetLookup = (timestamp: number) => number` (seconds)
  - `export const buildOffsetLookup = (points: ReadonlyArray<{ timestamp: number; localTime: string }>, fallbackSeconds: number): OffsetLookup`

- [ ] **Step 1: Write failing tests** in `dateTime.test.ts`, as a new `describe('offsetFromLocalTime')` and `describe('buildOffsetLookup')`:

```ts
const ts = (iso: string) => new Date(iso).getTime();
// offsetFromLocalTime
expect(offsetFromLocalTime('2027-03-14T01:54:00', ts('2027-03-14T06:54:00Z'))).toBe(-18000); // EST
expect(offsetFromLocalTime('2027-03-14T03:00:00', ts('2027-03-14T07:00:00Z'))).toBe(-14400); // EDT
expect(offsetFromLocalTime('2024-01-01T17:30:00', ts('2024-01-01T12:00:00Z'))).toBe(19800);  // +05:30
expect(offsetFromLocalTime('garbage', ts('2024-01-01T12:00:00Z'))).toBeNull();
expect(offsetFromLocalTime('', ts('2024-01-01T12:00:00Z'))).toBeNull();

// buildOffsetLookup: points straddling Boston spring-forward (07:00Z), given UNSORTED
const pts = [
  { timestamp: ts('2027-03-14T07:00:00Z'), localTime: '2027-03-14T03:00:00' },
  { timestamp: ts('2027-03-14T06:54:00Z'), localTime: '2027-03-14T01:54:00' },
  { timestamp: ts('2027-03-14T07:06:00Z'), localTime: 'bad' },              // skipped
];
const at = buildOffsetLookup(pts, -99);
expect(at(ts('2027-03-14T06:54:00Z'))).toBe(-18000);  // exact match
expect(at(ts('2027-03-14T06:56:00Z'))).toBe(-18000);  // nearer the EST point
expect(at(ts('2027-03-14T06:58:00Z'))).toBe(-14400);  // nearer the EDT point
expect(at(ts('2027-03-14T00:00:00Z'))).toBe(-18000);  // before first -> first
expect(at(ts('2027-03-15T00:00:00Z'))).toBe(-14400);  // after last -> last
expect(buildOffsetLookup([], -18000)(0)).toBe(-18000);
expect(buildOffsetLookup([{ timestamp: 0, localTime: 'x' }], -18000)(0)).toBe(-18000);
```

Also add `'formatStationTime is independent of the browser timezone'`. Reuse the existing child-process pattern from the `getStationDayBounds` TZ block, either by generalizing `runUnderZone` or by adding a sibling helper that calls `formatStationTime`. Under `TZ=America/Los_Angeles`, `formatStationTime(ts('2027-03-14T09:30:00Z'), -14400)` must be `'05:30 AM'`. Today it returns `'06:30 AM'`, because the shifted instant crosses LA's 10:00Z change. Under `TZ=UTC` it must give the same `'05:30 AM'`.

- [ ] **Step 2: Run to verify failure**

Run: `cd web && npx jest src/utils/__tests__/dateTime.test.ts`
Expected: FAIL. `offsetFromLocalTime` and `buildOffsetLookup` are not exported, and the LA case returns `06:30 AM`.

- [ ] **Step 3: Implement in `web/src/utils/dateTime.tsx`**
  - `offsetFromLocalTime`: match `^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$`, then `Date.UTC(...)`. Return `Math.round((wallMs - timestamp) / 1000)`, or `null` if there is no match or the result is not finite. Do not use `new Date(localTime)`, because that parses in the browser zone.
  - `buildOffsetLookup`: map the points to `{t, off}`, drop `null` offsets, and sort by `t`. The returned function binary-searches for the nearest `t`; on a tie, use the earlier point. With no points, return `fallbackSeconds`.
  - `formatTimeWithTimezone` and the offset branch of `formatStationDateTime`: format `new Date(timestamp + offsetSeconds * 1000)` with `timeZone: 'UTC'` added to the existing `toLocale*String` options, and drop the `getTimezoneOffset()` term. Output format is unchanged (`'04:00 AM'` style).

- [ ] **Step 4: Run all web tests**

Run: `cd web && npm test && npm run lint`
Expected: all pass. The existing `formatTime`, `formatStationTime` and `formatStationDateTime` expectations are unchanged.

- [ ] **Step 5: Commit**

```bash
git add web/src/utils/dateTime.tsx web/src/utils/__tests__/dateTime.test.ts
git commit   # message: per-point station offset lookup from localTime; station-time formatting no longer depends on the browser's DST (#22)
```

### Task 2: TideChart uses the per-point offset, plus ADR

**Files:**
- Modify: `web/src/components/TideChart.tsx`
- Create: `web/src/components/__tests__/TideChart.test.tsx`
- Create: `docs/decisions/0040-web-chart-offset-from-local-time.md`; add it to `docs/decisions/README.md` and to the Decisions list in `web/CLAUDE.md`

**Interfaces:**
- Consumes: `buildOffsetLookup`, `OffsetLookup`, `formatStationTime`, `getStationDayBounds` from Task 1 (`@/utils/dateTime`).

- [ ] **Step 1: Write failing test `TideChart.test.tsx`**

Setup:
- `jest.mock('highcharts-react-official', ...)` with a component that stores its `options` prop in a module variable and renders `null`.
- `jest.mock('@/context/TideContext', ...)` so that `useTideContext` returns `{ tideData, fetchTideData: jest.fn() }`.
- `tideData` fixture: Boston 8443970, `timeZoneOffsetSeconds: -18000` (request-time EST, deliberately stale for the post-change side). Predictions every 6 min from `2027-03-14T06:00Z` to `08:00Z`, with correct `localTime` values (EST before 07:00Z, EDT from 07:00Z). Extremes: one `HIGH` at `2027-03-14T07:30:00Z`, `localTime` `'2027-03-14T03:30:00'`.

Tests:
- `'axis labels switch from EST to EDT with no 02:xx'`: call `options.xAxis.labels.formatter` with `{ value }` as `this` for each prediction timestamp. The label for `06:54Z` is `'01:54 AM'` and for `07:00Z` is `'03:00 AM'`. No label matches `/^02:/`.
- `'extreme tooltip uses the post-change offset'`: call `options.tooltip.formatter` with `this = { x: ts('2027-03-14T07:30:00Z'), y: 9 }`. The output contains `'03:30 AM'` and `'HIGH Tide'`.
- `'curve tooltip uses the post-change offset'`: `this = { x: ts('2027-03-14T07:12:00Z'), y: 5 }`, more than 15 min from the extreme. The output contains `'03:12 AM'`.
- `'fall-back day keeps the repeated 01:xx hour in order'`: separate fixture for `2027-11-07`. A point at `05:54Z` has localTime `01:54` (EDT) and a point at `06:00Z` has localTime `01:00` (EST). Fallback `-14400`. The labels are `'01:54 AM'` then `'01:00 AM'`.
- `'refresh window uses the offset from the data, not the fallback'`: the refresh check uses browser-local `getHours()`, and the Jest TZ differs between machines. So find the boundary in the test: `const d = new Date('2027-03-15T16:00:00Z'); d.setMinutes(0, 0, 0); while (d.getHours() % 6 !== 0) d.setTime(d.getTime() + 3600e3);`. That lands between 16:00Z and 21:00Z. Set `jest.useFakeTimers().setSystemTime(d.getTime() - 30_000)` before rendering, then `act(() => jest.advanceTimersByTime(60_000))`.
  - Fixture: predictions every 6 min from `2027-03-15T15:00Z` to `23:00Z` with EDT `localTime` values (offset -14400). Set the fallback `timeZoneOffsetSeconds` to `+36000`. That is deliberately wrong: it would put the station day on Mar 16.
  - Assert that `fetchTideData` was called with `('8443970', '2027-03-14T12:00:00', '2027-03-16T12:00:00')`.
  - Restore real timers afterwards.

- [ ] **Step 2: Run to verify failure**

Run: `cd web && npx jest src/components/__tests__/TideChart.test.tsx`
Expected: FAIL. Post-change labels read `02:00 AM` and `02:30 AM` (the stale -18000 offset), and the refresh window uses Mar 16.

- [ ] **Step 3: Implement in `TideChart.tsx`**

Build `offsetAt = buildOffsetLookup([...tideData.predictions, ...tideData.extremes], tideData.timeZoneOffsetSeconds)` once per render, after the existing null and empty-array guards. Replace all four uses of `tideData.timeZoneOffsetSeconds`: the axis formatter, both tooltip branches, and `getStationDayBounds(newTime, offsetAt(newTime))`. In the effect, `tideData` is already a dependency. Build the lookup inside the interval callback from the same arrays (`?? []`), so the effect does not read a render-scope value that it does not list.

- [ ] **Step 4: Run all web tests, lint, build**

Run: `cd web && npm test && npm run lint && npm run build`
Expected: all pass.

- [ ] **Step 5: Write ADR 0040**

Follow the format of `docs/decisions/0038-*.md` (Status, Date, Context, Decision, Alternatives rejected, Consequences, Platforms, Source):
- **Decision:** the web derives each point's offset from `localTime - timestamp` and labels with the nearest point's offset. Station-time formatting uses `timeZone: 'UTC'` on a shifted instant, so the browser's zone never applies.
- **Alternatives rejected:** an IANA `timeZone` field (null for 87 stations: the 22 US-rules and 65 fixed fallbacks).
- **Consequences:** ticks stay at UTC 4-hour positions (Highcharts 12 has no per-timestamp offset hook). A tick within 3 min of the transition instant may take either side's offset. Stored `Station.timeZoneOffset` is unchanged and unused for display.

Add it to `docs/decisions/README.md` in that file's style, and add a line under Key decisions in `web/CLAUDE.md`.

- [ ] **Step 6: Commit**

```bash
git add web/src/components/TideChart.tsx web/src/components/__tests__/TideChart.test.tsx docs/decisions/0040-web-chart-offset-from-local-time.md docs/decisions/README.md web/CLAUDE.md
git commit   # message: TideChart labels each time with the offset in effect at that instant (#22); ADR 0040
```
