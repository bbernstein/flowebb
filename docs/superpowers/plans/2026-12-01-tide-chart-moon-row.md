# Tide Chart Moon Row Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a daily moon row above the web tide chart. It shows the phase, distance (as icon size), perigee/apogee tags and a king-tide crown, and opens a details card with a distance gauge on hover or tap.

**Architecture:** A pure astronomy module (`utils/moon.ts`, Meeus algorithms) feeds a per-day model (`utils/moonDays.ts`) and text helpers (`utils/moonText.ts`). A React SVG layer (`MoonRow`) sits inside the draggable strip, above the Highcharts plot, in a new 44 px top band. A React card (`MoonDetails`) sits in the viewport. `TideChart` wires them together and closes the card whenever the view moves.

**Tech Stack:** Next.js 15 static export, React 18, TypeScript, MUI, Highcharts 12, Jest + React Testing Library. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-01-tide-chart-moon-row-design.md` (mockup: `docs/superpowers/mockups/2026-12-01-moon-row.html`). Read both before any task.

## Global Constraints

- Web only (`web/`). No backend, schema, infra or firmware change. No new npm dependency.
- Run commands from `web/`: `npm test -- <path>`, `npm run lint`, and `npm run build` in the final task.
- Station-local time everywhere: use the `offsetAt: OffsetLookup` lookup, `stationNoonOf`, `formatStationTime`, and `formatDayLabel` (in `components/tideChartOptions.ts`, gives "Wed Dec 23").
- Radius: linear from 8 px at ≥ 406,700 km to 12 px at ≤ 356,500 km, clamped.
- King tide: a `new` or `full` phase event with `distanceKm < 361_000`.
- Reference instant per day: the principal-phase instant if the day has one, else the apsis instant, else station-local noon. It sets fraction, waxing, distance and radius. The moon is always *placed* at noon.
- Labels: `New`/`1st Q`/`Full`/`3rd Q`. Short form `N`/`1Q`/`F`/`3Q` when `shortDayLabels(pxPerHour)` is true.
- Colors: dark `#3E4A5B`, lit `#FFF3C4`, outline `#8A96A6`, crown `#F2B705` with `#9A6B00` stroke, P tag `#1565C0`, A tag `#78909C`, label `#455A64` (king `#9A6B00`), row background `#F7F9FC`, row bottom line `#E3E8EF`.
- Accuracy: phase times ±5 min, apogee ±15 min, perigee ±35 min, distances ±300 km against the published values in Task 1.
- No per-frame React state updates or Highcharts redraws from moon code.
- If a change makes an existing test fail (other than the `CHART_HEIGHT` / `PLOT_MARGIN` value updates named in Task 3), stop and ask the owner before changing that test.
- Every new function and component is covered by unit tests.

## Review Focus

1. **A phase or apsis instant exactly at station midnight** belongs to the day that starts then (half-open `[start, end)`). Test in Task 2.
2. **A DST transition day** (23 or 25 hours long): events still land on the right day, and the moon is still at local noon. Test in Task 2.
3. **Days at the edge of the rendered window**: events are searched with a one-day pad, so the edge day still gets its phase, P/A and crown. Test in Task 2.
4. **A station with no latitude** (`latitude` undefined): treat it as northern (not mirrored), without crashing. Test in Task 6.
5. **A card open when the station changes or the chart redraws for new data**: it closes and never points at a moon that has moved. Test in Task 6.

---

### Task 1: Astronomy module

**Files:**
- Create: `web/src/utils/moon.ts`
- Test: `web/src/utils/__tests__/moon.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type PhaseKind = 'new' | 'first' | 'full' | 'last';
  export type ApsisKind = 'perigee' | 'apogee';
  export interface PhaseEvent { t: number; kind: PhaseKind; distanceKm: number }
  export interface ApsisEvent { t: number; kind: ApsisKind; distanceKm: number }
  export const KING_TIDE_KM = 361_000;
  export function moonDistanceKm(t: number): number;                       // geocentric, km
  export function moonIllumination(t: number): { fraction: number; phase: number }; // phase 0..1: 0 new, .25 first, .5 full, .75 last
  export function moonPhaseEvents(start: number, end: number): PhaseEvent[]; // start <= t < end, ascending
  export function moonApsisEvents(start: number, end: number): ApsisEvent[]; // start <= t < end, ascending
  export function nextApsis(t: number): ApsisEvent;                         // first event with event.t > t
  export function isKingTide(e: PhaseEvent): boolean;
  ```
  All times are UTC epoch ms.

- [ ] **Step 1: Write the failing tests** in `moon.test.ts`. Use a helper `utc(y, mo, d, h, mi)` that returns `Date.UTC(y, mo - 1, d, h, mi)`, and `const MIN = 60_000`.

  Reference values. Phases are from USNO (`aa.usno.navy.mil/api/moon/phases/year?year=2026`), in UT. Apsides are from Espenak (`astropixels.com/ephemeris/moon/moonperap2001.html`), in GMT.

  ```ts
  const PHASES = [
    ['last',  utc(2026,12,1,6,8)],  ['new',  utc(2026,12,9,0,52)],
    ['first', utc(2026,12,17,5,42)], ['full', utc(2026,12,24,1,28)],
    ['last',  utc(2026,12,30,18,59)],
  ];
  const APSIDES = [
    ['apogee',  utc(2026,11,13,17,50), 405_619], ['perigee', utc(2026,11,25,20,58), 359_348],
    ['apogee',  utc(2026,12,11,6,46),  406_421], ['perigee', utc(2026,12,24,8,30),  356_650],
    ['apogee',  utc(2027,1,7,8,10),    406_610], ['perigee', utc(2027,1,21,21,49),  357_285],
  ];
  ```
  Tests:
  - `moonPhaseEvents(utc(2026,12,1,0,0), utc(2027,1,1,0,0))` returns exactly 5 events, with kinds in `PHASES` order and each `|t − expected| ≤ 5*MIN`.
  - `moonApsisEvents(utc(2026,11,1,0,0), utc(2027,2,1,0,0))` returns exactly 6 events with the kinds in order. Perigee `|Δt| ≤ 35*MIN`, apogee `|Δt| ≤ 15*MIN`, and `|distanceKm − listed| ≤ 300`.
  - `moonDistanceKm(t)` at each `APSIDES` time is within 300 km of the listed distance.
  - Half-open ranges: `moonPhaseEvents(e.t, e.t + 1)` contains `e`, and `moonPhaseEvents(e.t - 1000, e.t)` does not (use the Dec 24 full event from the first call).
  - `moonIllumination` at the Dec 24 full instant: `fraction > 0.99` and `|phase − 0.5| < 0.01`. At the Dec 9 new instant: `fraction < 0.01`. At the Dec 17 first-quarter instant: `|fraction − 0.5| < 0.02` and `|phase − 0.25| < 0.01`. At Dec 20 12:00 UTC (waxing gibbous): `0.5 < phase < 0.75` is false, and `0.25 < phase < 0.5` is true.
  - `nextApsis(utc(2026,12,18,20,0))` is the Dec 24 perigee (`kind 'perigee'`, within 35 min). `nextApsis` of that perigee's own `t` is the Jan 7 apogee.
  - `isKingTide`: true for the Dec 24 full event, false for the Dec 9 new event. True for the new moons at USNO `utc(2026,5,16,20,1)` and `utc(2026,6,15,2,54)`, found via `moonPhaseEvents` over May and June 2026. False for any `first` or `last` event, even with `distanceKm: 350_000`.

- [ ] **Step 2: Run to verify they fail**
  Run: `npm test -- src/utils/__tests__/moon.test.ts`
  Expected: FAIL (cannot find module `@/utils/moon`).

- [ ] **Step 3: Implement `web/src/utils/moon.ts`**
  Follow Meeus, *Astronomical Algorithms* (2nd ed.):
  - Phases: ch. 49 (mean phase plus the periodic and additional corrections). The result is JDE (TT). Subtract ΔT = 69 s to get UT ms.
  - Apsides: ch. 50 (mean apsis plus the perigee/apogee correction series). The distance comes from that chapter's parallax (`6378.14 / sin(parallax)`), and the time from JDE minus ΔT.
  - Distance at any instant: ch. 47, using enough of the Σr distance terms to stay within 300 km.
  - Illumination: ch. 48 phase angle, from ch. 47 moon and ch. 25 low-precision sun positions. `fraction = (1 + cos i) / 2`. `phase` is the elongation in longitude, normalized to 0..1.
  - Range queries: iterate lunation (or half-anomalistic-month) indices `k` covering `[start, end)` with a one-cycle pad, compute each event, and filter to `start <= t < end`.
  - Each `PhaseEvent.distanceKm` is `moonDistanceKm(t)`.

  Keep it pure (no `Date.now()`). Add a short doc comment per export naming the Meeus chapter.

- [ ] **Step 4: Run tests to verify they pass**
  Run: `npm test -- src/utils/__tests__/moon.test.ts`
  Expected: PASS. If a reference value misses its tolerance, fix the algorithm. Never widen the tolerance.

- [ ] **Step 5: Lint and commit**
  Run: `npm run lint`. Expected: no errors.
  ```bash
  git add web/src/utils/moon.ts web/src/utils/__tests__/moon.test.ts
  git commit -m "web: add moon phase, distance and apsis calculations (Meeus)"
  ```

---

### Task 2: Per-day moon model and text

**Files:**
- Create: `web/src/utils/moonDays.ts`, `web/src/utils/moonText.ts`
- Test: `web/src/utils/__tests__/moonDays.test.ts`, `web/src/utils/__tests__/moonText.test.ts`

**Interfaces:**
- Consumes: Task 1 exports; `stationNoonOf` and `dayKeyAt` from `@/utils/tideDays`; `OffsetLookup` and `formatStationTime` from `@/utils/dateTime`; `formatDayLabel` from `@/components/tideChartOptions`.
- Produces (`moonDays.ts`):
  ```ts
  export const D_PERIGEE_KM = 356_500; export const D_APOGEE_KM = 406_700;
  export const R_MIN_PX = 8; export const R_MAX_PX = 12;
  export function closeness(km: number): number;   // 0 at >= D_APOGEE_KM, 1 at <= D_PERIGEE_KM, linear, clamped
  export function moonRadius(km: number): number;  // R_MIN_PX + (R_MAX_PX - R_MIN_PX) * closeness(km)
  export interface MoonDay {
    key: string; noon: number; ref: number;
    cycle: number;    // moonIllumination(ref).phase, 0..1
    fraction: number; waxing: boolean; distanceKm: number; radius: number;
    phase: PhaseEvent | null; apsis: ApsisEvent | null; king: boolean;
  }
  export function moonDaysFor(
    days: readonly { key: string; start: number; end: number }[],
    offsetAt: OffsetLookup,
  ): MoonDay[];
  ```
  `moonDaysFor` calls `moonPhaseEvents` and `moonApsisEvents` once each over `[days[0].start − 1 day, days[last].end + 1 day)`. It assigns each event to the day with `start <= t < end`, and computes illumination and distance at `ref`. `cycle` = illumination phase, `waxing = cycle < 0.5`. It returns `[]` for no days.
- Produces (`moonText.ts`):
  ```ts
  export const PHASE_TEXT: Record<PhaseKind, { label: string; short: string; name: string }>;
  // new: 'New','N','New moon'; first: '1st Q','1Q','First quarter'; full: 'Full','F','Full moon'; last: '3rd Q','3Q','Last quarter'
  export function phaseNameAt(phase: number): string; // <.25 'Waxing crescent', <.5 'Waxing gibbous', <.75 'Waning gibbous', else 'Waning crescent'
  export function formatKm(km: number): string;       // rounded to 100: '380,400 km'
  export function relativeDay(fromKey: string, toKey: string): string; // 'today' | 'tomorrow' | 'in N days'
  export function moonTitle(day: MoonDay, offsetAt: OffsetLookup): { name: string; when: string };
  export function kingTideText(kind: 'new' | 'full'): string;
  export function trendText(day: MoonDay, next: ApsisEvent, offsetAt: OffsetLookup): string;
  export function moonAriaLabel(day: MoonDay, next: ApsisEvent, offsetAt: OffsetLookup): string;
  ```

- [ ] **Step 1: Write the failing `moonDays` tests.** Use `const PST = () => -28_800` and days built with `stationMidnightOf` for keys `2026-12-18 … 2026-12-24`.
  - `closeness(406_700) === 0`, `closeness(500_000) === 0`, `closeness(356_500) === 1`, `closeness(300_000) === 1`, and `closeness(381_600)` ≈ 0.5 (±0.001). `moonRadius(406_700) === 8`, `moonRadius(356_500) === 12`.
  - Dec 18–24 (PST): exactly one day has `phase?.kind === 'full'`, and its key is `2026-12-23` (USNO 01:28 UTC Dec 24 = 17:28 PST Dec 23). That day has `king === true`, `ref === phase.t`, and `fraction > 0.99`. Day `2026-12-20` has `phase === null`, `apsis === null`, `ref === noon`, and `noon === stationNoonOf('2026-12-20', PST)`.
  - Radii increase day by day from `2026-12-18` to `2026-12-23`.
  - Days `2026-12-09 … 2026-12-11` (PST): day `2026-12-10` has `apsis?.kind === 'apogee'` (Espenak 06:46 UTC Dec 11 = 22:46 PST Dec 10) and `ref === apsis.t`. The other two have `apsis === null`. (Not the Dec 24 perigee: 00:30 PST is within its ±35 min tolerance of midnight.)
  - **Midnight edge (Review Focus 1):** build two days whose boundary is set to that full event's `t`. The event belongs to the later day only.
  - **DST day (Review Focus 2):** with an offset lookup switching from −25,200 to −28,800 at `Date.UTC(2026,10,1,9,0)` (US fall-back), days `2026-10-31 … 2026-11-02` from `stationMidnightOf`. Day `2026-11-01` spans 25 hours, its `noon` equals `stationNoonOf('2026-11-01', lookup)`, and the USNO last quarter `2026-11-01 20:28 UTC` (12:28 PST) is on `2026-11-01`.
  - **Window edge (Review Focus 3):** `moonDaysFor` with only day `2026-12-23` still finds the full phase and the crown.
  - `moonDaysFor([], PST)` is `[]`.

- [ ] **Step 2: Write the failing `moonText` tests.** Use synthetic `MoonDay`s, not computed ones, with `PST`.
  ```ts
  const full = { t: Date.UTC(2026,11,24,1,28), kind: 'full', distanceKm: 356_812 } as PhaseEvent;
  const peri = { t: Date.UTC(2026,11,24,8,30), kind: 'perigee', distanceKm: 356_650 } as ApsisEvent;
  const kingDay: MoonDay = { key: '2026-12-23', noon: /* stationNoonOf */, ref: full.t, cycle: 0.5, fraction: 1,
    waxing: false, distanceKm: 356_812, radius: 12, phase: full, apsis: null, king: true };
  ```
  - `moonTitle(kingDay, PST)` → `{ name: 'Full moon', when: 'Wed Dec 23, 05:28 PM' }`.
  - A plain day (`2026-12-18`, `phase: null`, `cycle: 0.32`) → `{ name: 'Waxing gibbous', when: 'Fri Dec 18' }`. Also `phaseNameAt(0.1)` is 'Waxing crescent', `0.3` is 'Waxing gibbous', `0.6` is 'Waning gibbous', `0.9` is 'Waning crescent'.
  - `kingTideText('full')` → `'♛ King tide: full moon near perigee. Expect extra-high highs and extra-low lows over the next ~3 days.'`, and `'new'` gives the same text with "new moon".
  - `formatKm(380_412) === '380,400 km'`.
  - `relativeDay('2026-12-23','2026-12-23') === 'today'`, `…'2026-12-24'` → `'tomorrow'`, `'2026-12-18'→'2026-12-24'` → `'in 6 days'`.
  - `trendText(kingDay, peri, PST) === '↘ Getting closer · perigee Thu Dec 24 (tomorrow)'`.
  - Moving away: a day `2026-12-09` with `next = { kind: 'apogee', t: Date.UTC(2026,11,11,6,46) }` → `'↗ Moving away · apogee Thu Dec 10 (tomorrow)'` (06:46 UTC Dec 11 = Dec 10 PST).
  - Apsis day: a day `2026-12-24` with `apsis: peri` → `'Closest point (perigee) today at 12:30 AM'`. For apogee: `'Farthest point (apogee) today at …'`.
  - `moonAriaLabel(kingDay, peri, PST) === 'Full moon, Wed Dec 23, 05:28 PM, king tide, 356,800 km, getting closer'`. An apsis day ends with `'closest point (perigee)'`.

- [ ] **Step 3: Run both test files to verify they fail**
  Run: `npm test -- src/utils/__tests__/moonDays.test.ts src/utils/__tests__/moonText.test.ts`. Expected: FAIL (modules missing).

- [ ] **Step 4: Implement `moonDays.ts` and `moonText.ts`** to the interfaces above. In `trendText`, the "getting closer / moving away" wording follows `next.kind` (`perigee` means closer). Day names come from `formatDayLabel(t, offsetAt)`, times from `formatStationTime(t, offsetAt(t))`, and the day keys for `relativeDay` from `dayKeyAt(t, offsetAt)`.

- [ ] **Step 5: Run tests to verify they pass.** Same command. Expected: PASS.

- [ ] **Step 6: Lint and commit**
  ```bash
  git add web/src/utils/moonDays.ts web/src/utils/moonText.ts web/src/utils/__tests__/moonDays.test.ts web/src/utils/__tests__/moonText.test.ts
  git commit -m "web: per-day moon model and moon text for the tide chart"
  ```

---

### Task 3: Make room for the moon row; keep the tide tooltip out of it

**Files:**
- Modify: `web/src/components/tideChartOptions.ts` (`CHART_HEIGHT`, `PLOT_MARGIN`, the tooltip `positioner`)
- Test: `web/src/components/__tests__/tideChartOptions.test.ts`

**Interfaces:**
- Produces: `export const MOON_ROW_HEIGHT = 44;` `CHART_HEIGHT = 344;` `PLOT_MARGIN = { top: 60, right: 0, bottom: 56, left: 0 }` (`top` = 16 + `MOON_ROW_HEIGHT`).

- [ ] **Step 1: Update the value tests and add the flip test.**
  - Existing `expect(plotYFor(10, { min: 0, max: 10 })).toBe(16)` becomes `toBe(60)`. This is an allowed `PLOT_MARGIN` value update.
  - New test `positioner flips below when above would cross the plot top`. With `chart: { plotLeft: 0, plotTop: 60, … }`, `plotY: 20`, and a label 40 px tall: above = 20 + 60 − 40 − 10 = 30 < 60, so `y === 20 + 60 + 10`. With `plotY: 120`: `y === 120 + 60 − 40 − 10`.
- [ ] **Step 2: Run** `npm test -- src/components/__tests__/tideChartOptions.test.ts`. Expected: the new and updated tests FAIL.
- [ ] **Step 3: Implement.** Set the constants. In the positioner, change `above < 0` to `above < this.chart.plotTop`.
- [ ] **Step 4: Run the full web suite** `npm test`. Expected: PASS. If any *other* existing test fails (e.g. `TideChart.test.tsx` positioner cases with `plotTop: 16`), stop and ask the owner before editing it.
- [ ] **Step 5: Lint and commit**
  ```bash
  git add web/src/components/tideChartOptions.ts web/src/components/__tests__/tideChartOptions.test.ts
  git commit -m "web: add a 44 px moon band above the tide plot; tooltip flips at plot top"
  ```

---

### Task 4: Moon icon and moon row components

**Files:**
- Create: `web/src/components/MoonIcon.tsx`, `web/src/components/MoonRow.tsx`
- Test: `web/src/components/__tests__/MoonIcon.test.tsx`, `web/src/components/__tests__/MoonRow.test.tsx`

**Interfaces:**
- Consumes: `MoonDay`, `PHASE_TEXT`, `moonAriaLabel` (Task 2); `nextApsis` (Task 1); `MOON_ROW_HEIGHT` (Task 3); `msToPx` from `@/utils/chartScale`; `DRAG_THRESHOLD_PX` from `@/utils/panController`.
- Produces:
  ```ts
  // MoonIcon.tsx
  export function moonLitPath(cx: number, cy: number, r: number, fraction: number, litRight: boolean): string | null;
  export default function MoonIcon(props: {
    cx: number; cy: number; r: number; fraction: number; litRight: boolean;
    tag?: 'P' | 'A'; king?: boolean;
  }): JSX.Element; // renders <g>: dark disc, lit path, outline, optional crown (data-testid="moon-crown"), optional tag (data-testid="moon-tag")
  // MoonRow.tsx
  export const MOON_CY = 26; export const MOON_HIT_WIDTH = 36;
  export default function MoonRow(props: {
    days: MoonDay[]; windowStart: number; pxPerHour: number; width: number;
    short: boolean; southern: boolean; offsetAt: OffsetLookup;
    onHover(key: string | null): void; onTap(key: string): void;
  }): JSX.Element; // <svg data-testid="moon-row"> absolutely positioned at the strip top, MOON_ROW_HEIGHT tall
  ```

- [ ] **Step 1: Write the failing tests.**
  - `moonLitPath`: returns `null` when `fraction < 0.01`. For `fraction = 1`, the path's terminator x-radius equals `r`. For `fraction = 0.5`, the terminator x-radius is `0`. A waxing crescent (`litRight`, `fraction 0.2`) uses sweep flags `1` then `0`, a waxing gibbous (`0.8`) uses `1` then `1`, and with `litRight=false` the flags mirror (`0`/`1`, `0`/`0`). This is the mockup algorithm:
    ```ts
    // rx = r*|2f−1|; top=(cx,cy−r), bot=(cx,cy+r)
    // litRight:  M top A r r 0 0 1 bot A rx r 0 0 (f<.5?0:1) top Z
    // !litRight: M top A r r 0 0 0 bot A rx r 0 0 (f<.5?1:0) top Z
    ```
  - `MoonIcon`: has no crown or tag by default. `king` renders `moon-crown`, and `tag="P"` renders `moon-tag` with text `P` and fill `#1565C0` (`A` gets `#78909C`).
  - `MoonRow` with three synthetic days (one Full + king, one perigee, one plain), `windowStart` set to the first day's start and `pxPerHour 15`:
    - It renders 3 elements with `data-moon-key`, each `role="img"` with `aria-label === moonAriaLabel(day, nextApsis(day.ref), offsetAt)`. Each is centered at `x = msToPx(day.noon − windowStart, 15)`, with circle `r === day.radius`.
    - Labels: `Full` on the full day (fill `#9A6B00`), and `F` when `short`. There is no label on a plain day.
    - The crown is only on the king day, and `moon-tag` `P` only on the perigee day.
    - `southern` flips `litRight`: for a waxing day the lit path differs from the northern one, and equals `moonLitPath(..., litRight=false)`.
    - Mouse: `pointerEnter` with `pointerType: 'mouse'` calls `onHover(key)`, and `pointerLeave` calls `onHover(null)`.
    - Touch: `pointerDown` at clientX 100 then `pointerUp` at 103 (`pointerType: 'touch'`) calls `onTap(key)`. Down at 100 then up at 110 does not. A mouse pointerUp never calls `onTap`.
    - The svg has `height === MOON_ROW_HEIGHT` and a background rect with fill `#F7F9FC`.
- [ ] **Step 2: Run** `npm test -- src/components/__tests__/MoonIcon.test.tsx src/components/__tests__/MoonRow.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement both components.**
  - The crown sits on the moon top (base at `cy − r + 1`), `max(11, 1.25r)` wide.
  - The tag is an 11×12 rounded rect at the moon's top-right with a 9 px bold white letter. Copy the shapes from the mockup's `crown()` / `drawMoon()`.
  - The label sits at `x = cx + r + (tag ? 12 : 5)`, 12 px (10 px when `short`), weight 600.
  - Each day's hit area is a transparent rect `MOON_HIT_WIDTH` wide spanning the row, inside the `data-moon-key` group.
  - Store the pointer-down x per `pointerId` in a ref. Do not stop propagation, so drags still reach `useChartPan`.
- [ ] **Step 4: Run tests.** Expected: PASS.
- [ ] **Step 5: Lint and commit**
  ```bash
  git add web/src/components/MoonIcon.tsx web/src/components/MoonRow.tsx web/src/components/__tests__/MoonIcon.test.tsx web/src/components/__tests__/MoonRow.test.tsx
  git commit -m "web: moon icon and daily moon row components"
  ```

---

### Task 5: Moon details card

**Files:**
- Create: `web/src/components/MoonDetails.tsx`
- Test: `web/src/components/__tests__/MoonDetails.test.tsx`

**Interfaces:**
- Consumes: `MoonDay`, `closeness` (Task 2); `moonTitle`, `kingTideText`, `formatKm`, `trendText` (Task 2); `ApsisEvent` (Task 1).
- Produces:
  ```ts
  export const MOON_CARD_WIDTH = 260;
  export const GAUGE_WIDTH = 222;
  export default function MoonDetails(props: {
    day: MoonDay; next: ApsisEvent; offsetAt: OffsetLookup; left: number; top: number;
  }): JSX.Element; // data-testid="moon-details", aria-hidden="true", position absolute at left/top
  ```

- [ ] **Step 1: Write the failing tests** using the Task 2 synthetic `kingDay` and `peri`.
  - The text contains `Full moon`, `Wed Dec 23, 05:28 PM`, `100% lit` (`Math.round(fraction*100)`), `356,800 km`, `Farthest (apogee)`, `Closest (perigee)`, and `↘ Getting closer · perigee Thu Dec 24 (tomorrow)`.
  - The king line (`kingTideText('full')`) is present for `kingDay` and absent for a plain day.
  - The gauge marker (`data-testid="moon-gauge-marker"`) has `cx === 6 + closeness(day.distanceKm) * (GAUGE_WIDTH − 12)`.
  - The root has `aria-hidden="true"` and its style has `left` and `top` from props.
- [ ] **Step 2: Run** `npm test -- src/components/__tests__/MoonDetails.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Style it like the tide tooltip: white, 1 px `#bbb` border, 6 px radius, `0 2px 8px rgba(0,0,0,.18)` shadow, 12 px text, 8×10 padding, `pointerEvents: 'none'`, `zIndex: 2`.
  - The gauge is an SVG `GAUGE_WIDTH`×32: an 8 px bar with a linear gradient from `#E3E8EF` to `#1565C0`, a white marker with a dark ring (r 6), and the two 10 px end labels.
  - The king line is colored `#9A6B00`.
  - Gradient ids must be unique per instance (`useId`).
- [ ] **Step 4: Run tests.** Expected: PASS.
- [ ] **Step 5: Lint and commit**
  ```bash
  git add web/src/components/MoonDetails.tsx web/src/components/__tests__/MoonDetails.test.tsx
  git commit -m "web: moon details card with distance gauge and perigee/apogee countdown"
  ```

---

### Task 6: Wire the moon row into the tide chart

**Files:**
- Modify: `web/src/components/TideChart.tsx`, `web/src/components/TideInfo.tsx`, `web/src/app/page.tsx`
- Test: `web/src/components/__tests__/TideChart.test.tsx`, `web/src/components/__tests__/TideInfo.test.tsx`

**Interfaces:**
- Consumes: Tasks 1–5. In `TideChart`: `days` (`WindowDay[]`), `win`, `scale`, `offsetAt`, `currentPlacement()`, `widthRef`, `hideHover()`, and the `PanCallbacks` object.
- Produces: `TideChart({ latitude }: { latitude?: number })` and `TideInfo` prop `latitude?: number`. `page.tsx` passes `displayStation.latitude`.

- [ ] **Step 1: Write the failing tests** in `TideChart.test.tsx`, following the file's existing render and mocking setup.
  - `renders one moon per rendered day inside the strip`: `getByTestId('tide-strip')` contains `moon-row`, and the `[data-moon-key]` count equals the number of rendered days.
  - `hover opens the details card and leaving closes it`: mouse `pointerEnter` on a moon shows `moon-details`, and `pointerLeave` removes it.
  - `tap opens a pinned card; tapping the same moon closes it`.
  - `tapping elsewhere in the viewport closes a pinned card`: a `pointerDown` on `tide-viewport` outside any `[data-moon-key]` closes it.
  - `a drag closes the card and a drag that starts on a moon does not open one`: start a drag on a moon (down, move 40 px, up, `pointerType: 'touch'`). There is no `moon-details`, and the strip transform changed. Open a card first, then drag the viewport; it closes.
  - `zoom and keyboard movement close the card`: with a pinned card open, ArrowRight closes it. Reopen it; `+` (key zoom) closes it once the scale settles.
  - `card is placed under its moon and clamped inside the viewport`: `left === clamp(moonViewportX − MOON_CARD_WIDTH/2, 4, width − MOON_CARD_WIDTH − 4)` and `top === MOON_ROW_HEIGHT + 4`.
  - **Review Focus 4:** `no latitude renders northern moons`: with `latitude` undefined it renders without error, and the waxing day's lit path equals `moonLitPath(..., litRight=true)`. With `latitude={-14.3}` it uses `litRight=false`.
  - **Review Focus 5:** `station change closes the card`: open a card, rerender with tide data for another station, and `moon-details` is gone. Also `new data for the same window keeps the moons in place`: after a data version bump with an unchanged window, each moon's x is unchanged.
  - `TideInfo.test.tsx`: `passes latitude to TideChart`. Mock `TideChart` and assert it receives `latitude`.
- [ ] **Step 2: Run** `npm test -- src/components/__tests__/TideChart.test.tsx src/components/__tests__/TideInfo.test.tsx`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
  - `const moonDays = useMemo(() => moonDaysFor(days, offsetAt), [days, offsetAt]);` (`days` already tracks `viewVersion`).
  - Render `<MoonRow … short={shortDayLabels(scale)} southern={(latitude ?? 0) < 0} />` inside the strip after `HighchartsReact`, with `windowStart={win.startTime}`, `pxPerHour={scale}`, and `width` = the strip width.
  - Card state: `useState<{ key: string; pinned: boolean } | null>(null)`, mirrored in a ref. `closeMoon()` sets null only when the card is open, so `onMove` never renders when no card is open.
  - Call `closeMoon()` from `hideHover()` (drag start and zoom start already call it), from `onMove`, in an effect on `scale` changes, and on station change (where the controller/scale reset happens).
  - `onHover(key)`: ignored while a card is pinned. Otherwise it sets `{ key, pinned: false }` or null. `onTap(key)`: toggles the pinned card for `key`.
  - Add a viewport `onPointerDown`: if `!(e.target as Element).closest('[data-moon-key]')`, call `closeMoon()`.
  - Render `<MoonDetails>` in the viewport (sibling of `YAxisOverlay`). Moon viewport x = `placement.x + msToPx(day.noon − win.startTime, scale) * placement.ratio`, with `left` clamped as in the test, `top = MOON_ROW_HEIGHT + 4`, and `next = nextApsis(day.ref)`.
  - Thread `latitude` from `page.tsx` (`displayStation.latitude`) through `TideInfo` to `<TideChart latitude={latitude} />`.
- [ ] **Step 4: Run the full web suite** `npm test`. Expected: PASS. If any pre-existing test fails, stop and ask the owner.
- [ ] **Step 5: Lint, build, commit**
  Run `npm run lint` and `npm run build`. Expected: both clean.
  ```bash
  git add web/src/components/TideChart.tsx web/src/components/TideInfo.tsx web/src/app/page.tsx web/src/components/__tests__/TideChart.test.tsx web/src/components/__tests__/TideInfo.test.tsx
  git commit -m "web: show the daily moon row and moon details on the tide chart"
  ```

---

### Task 7: Decision record and docs

**Files:**
- Create: `docs/decisions/0045-tide-chart-moon-row.md`
- Modify: `docs/decisions/README.md` (index line after 0044), `web/CLAUDE.md` (the Decisions list; add `MoonRow`, `MoonIcon`, `MoonDetails` to the `src/components/` row and `moon`, `moonDays`, `moonText` to utilities in the directory map)
- Add: `docs/superpowers/specs/2026-12-01-tide-chart-moon-row-design.md` (mark `Status: approved by the owner 2026-12-01`), `docs/superpowers/mockups/2026-12-01-moon-row.html`, and this plan.

- [ ] **Step 1: Write ADR 0045**, following the README template (Status Accepted, Date 2026-12-01, Context, Decision, Alternatives rejected, Platforms: web, Source: the spec).
  - **Decision:** a moon row computed in the browser with Meeus (no dependency, no API field); a React SVG layer inside the strip; distance shown by size only (16–24 px), P/A tags, a crown when a new or full moon is under 361,000 km; the reference instant rule; a hover/tap card with gauge and countdown; the tide tooltip flips at the plot top.
  - **Alternatives rejected:** `astronomy-engine` (bundle size), `suncalc` (distance too coarse, no event search), backend field (schema change for station-independent data), Highcharts-rendered moons (coupled to the tooltip and redraws), and always-on distance line, ring or tinted row (the owner chose size only).
- [ ] **Step 2: Run repo checks** from the repo root: `bash scripts/check-repo-rules.sh`. Expected: pass.
- [ ] **Step 3: Commit**
  ```bash
  git add docs/decisions/0045-tide-chart-moon-row.md docs/decisions/README.md web/CLAUDE.md docs/superpowers/specs/2026-12-01-tide-chart-moon-row-design.md docs/superpowers/mockups/2026-12-01-moon-row.html docs/superpowers/plans/2026-12-01-tide-chart-moon-row.md
  git commit -m "docs: ADR 0045 and design for the tide chart moon row"
  ```
