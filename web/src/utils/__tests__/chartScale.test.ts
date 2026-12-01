import {
    MS_PER_HOUR,
    PAN_LIMIT_MS,
    clampCenter,
    computeYRange,
    msToPx,
    needsRewindow,
    pxToMs,
    renderWindowFor,
    stripTranslateX,
    yTicks,
} from '../chartScale';

describe('chartScale', () => {
    it('maps 1 hour to 15 px and back', () => {
        expect(msToPx(MS_PER_HOUR)).toBe(15);
        expect(pxToMs(15)).toBe(MS_PER_HOUR);
    });
    it('puts centerTime at the viewport center', () => {
        expect(stripTranslateX(0, 10 * MS_PER_HOUR, 300)).toBe(150 - 150);
        expect(stripTranslateX(0, 0, 300)).toBe(150);
    });
    it('clamps center to now ± 365 days', () => {
        expect(clampCenter(10 + PAN_LIMIT_MS + 5, 10)).toBe(10 + PAN_LIMIT_MS);
        expect(clampCenter(10 - PAN_LIMIT_MS - 5, 10)).toBe(10 - PAN_LIMIT_MS);
        expect(clampCenter(12, 10)).toBe(12);
    });
    it('pads and rounds to whole feet for ranges ≥ 3 ft', () => {
        expect(computeYRange(null, [0.3, 9.1])).toEqual({ min: -1, max: 10 });
    });
    it('rounds to half feet for small ranges', () => {
        expect(computeYRange(null, [1.2, 2.0])).toEqual({ min: 1.0, max: 2.5 });
    });
    it('handles a flat series with default padding', () => {
        expect(computeYRange(null, [2])).toEqual({ min: 1.5, max: 2.5 });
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
        expect(yTicks({ min: 0, max: 20 })).toEqual([0, 5, 10, 15, 20]);
    });

    const est = () => -18000;
    it('render window is center ± 3.5 days widened to station midnights', () => {
        const center = Date.parse('2027-01-10T17:00:00Z');
        const w = renderWindowFor(center, est, 300);
        expect(w.startTime).toBe(Date.parse('2027-01-07T05:00:00Z'));
        expect(w.endTime).toBe(Date.parse('2027-01-15T05:00:00Z'));
    });
    it('render window grows to half the viewport + 2 days on wide screens', () => {
        const center = Date.parse('2027-01-10T17:00:00Z');
        // 3000 px: half span = 100 h + 48 h = 148 h (> 84 h).
        const w = renderWindowFor(center, est, 3000);
        expect(w.startTime).toBe(Date.parse('2027-01-04T05:00:00Z'));
        expect(w.endTime).toBe(Date.parse('2027-01-17T05:00:00Z'));
        expect(msToPx(w.endTime - w.startTime)).toBeGreaterThan(3000);
        expect(needsRewindow(w, center, 3000)).toBe(false);
    });
    it('a 1200 px viewport does not need a re-window at the window center', () => {
        const center = Date.parse('2027-01-10T17:00:00Z');
        const w = renderWindowFor(center, est, 1200);
        expect(needsRewindow(w, center, 1200)).toBe(false);
        // Half the viewport (40 h) + 1 day from either edge triggers it.
        expect(needsRewindow(w, w.endTime - 65 * MS_PER_HOUR, 1200)).toBe(false);
        expect(needsRewindow(w, w.endTime - 63 * MS_PER_HOUR, 1200)).toBe(true);
        expect(needsRewindow(w, w.startTime + 65 * MS_PER_HOUR, 1200)).toBe(false);
        expect(needsRewindow(w, w.startTime + 63 * MS_PER_HOUR, 1200)).toBe(true);
    });
    it('needs a re-window within half a viewport + 1 day of an edge', () => {
        // 300 px: margin = 10 h + 24 h = 34 h.
        const w = { startTime: 0, endTime: 100 * MS_PER_HOUR };
        expect(needsRewindow(w, 50 * MS_PER_HOUR, 300)).toBe(false);
        expect(needsRewindow(w, 35 * MS_PER_HOUR, 300)).toBe(false);
        expect(needsRewindow(w, 29 * MS_PER_HOUR, 300)).toBe(true);
        expect(needsRewindow(w, 71 * MS_PER_HOUR, 300)).toBe(true);
    });
    it('converts at a given scale', () => {
        expect(msToPx(MS_PER_HOUR, 2)).toBe(2);
        expect(pxToMs(2, 2)).toBe(MS_PER_HOUR);
        expect(stripTranslateX(0, 10 * MS_PER_HOUR, 300, 3)).toBe(150 - 30);
    });
    it('render window grows in time when zoomed out', () => {
        const center = Date.parse('2027-01-10T17:00:00Z');
        const w15 = renderWindowFor(center, est, 300);
        const w2 = renderWindowFor(center, est, 300, 300 / 168);
        expect(w2.endTime - w2.startTime).toBeGreaterThan(w15.endTime - w15.startTime);
        // the viewport (7 days) plus 1 day each side fits
        expect(needsRewindow(w2, center, 300, 300 / 168)).toBe(false);
    });
});
