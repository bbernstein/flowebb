import { OffsetLookup } from '@/utils/dateTime';
import { addDays, dayKeyAt, stationMidnightOf } from '@/utils/tideDays';

export const PX_PER_HOUR = 15;
export const MS_PER_HOUR = 3_600_000;
export const MS_PER_DAY = 86_400_000;
export const PAN_LIMIT_MS = 365 * MS_PER_DAY;
export const RENDER_HALF_SPAN_MS = 3.5 * MS_PER_DAY;

export const msToPx = (ms: number, pxPerHour = PX_PER_HOUR): number =>
    (ms / MS_PER_HOUR) * pxPerHour;
export const pxToMs = (px: number, pxPerHour = PX_PER_HOUR): number =>
    (px / pxPerHour) * MS_PER_HOUR;

/** Horizontal translation of the strip so that centerTime sits at the viewport center. */
export const stripTranslateX = (
    stripStartTime: number,
    centerTime: number,
    viewportWidth: number,
    pxPerHour = PX_PER_HOUR,
): number => viewportWidth / 2 - msToPx(centerTime - stripStartTime, pxPerHour);

/** Keeps the center time within now ± 365 days. */
export const clampCenter = (centerTime: number, now: number): number =>
    Math.min(now + PAN_LIMIT_MS, Math.max(now - PAN_LIMIT_MS, centerTime));

export interface YRange {
    min: number;
    max: number;
}

/** Padded, rounded y-range for the heights; only ever expands `prev`. */
export const computeYRange = (prev: YRange | null, heights: readonly number[]): YRange | null => {
    if (heights.length === 0) return prev;
    let lo = Infinity;
    let hi = -Infinity;
    for (const h of heights) {
        if (h < lo) lo = h;
        if (h > hi) hi = h;
    }
    const pad = 0.1 * (hi - lo) || 0.5;
    const step = hi - lo < 3 ? 0.5 : 1;
    const min = Math.floor((lo - pad) / step) * step;
    const max = Math.ceil((hi + pad) / step) * step;
    return prev ? { min: Math.min(prev.min, min), max: Math.max(prev.max, max) } : { min, max };
};

/** Tick values within the range, with a step chosen by span. */
export const yTicks = (range: YRange): number[] => {
    const span = range.max - range.min;
    const step = span <= 3 ? 0.5 : span <= 8 ? 1 : span <= 16 ? 2 : 5;
    const ticks: number[] = [];
    const first = Math.ceil(range.min / step);
    for (let i = first; i * step <= range.max + 1e-9; i++) {
        ticks.push(Math.round(i * step * 100) / 100);
    }
    return ticks;
};

export interface RenderWindow {
    startTime: number;
    endTime: number;
}

/** Half span of the rendered window: 3.5 days, or half the viewport + 2 days if wider. */
const renderHalfSpan = (viewportWidth: number, pxPerHour: number): number =>
    Math.max(RENDER_HALF_SPAN_MS, pxToMs(viewportWidth / 2, pxPerHour) + 2 * MS_PER_DAY);

/** center ± the half span (see renderHalfSpan), widened outward to station midnights. */
export const renderWindowFor = (
    centerTime: number,
    offsetAt: OffsetLookup,
    viewportWidth: number,
    pxPerHour = PX_PER_HOUR,
): RenderWindow => {
    const half = renderHalfSpan(viewportWidth, pxPerHour);
    return {
        startTime: stationMidnightOf(dayKeyAt(centerTime - half, offsetAt), offsetAt),
        endTime: stationMidnightOf(addDays(dayKeyAt(centerTime + half, offsetAt), 1), offsetAt),
    };
};

/** True when the viewport plus 1 day on either side no longer fits inside the window. */
export const needsRewindow = (
    win: RenderWindow,
    centerTime: number,
    viewportWidth: number,
    pxPerHour = PX_PER_HOUR,
): boolean => {
    const margin = pxToMs(viewportWidth / 2, pxPerHour) + MS_PER_DAY;
    return centerTime - margin < win.startTime || centerTime + margin > win.endTime;
};
