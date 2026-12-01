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
        const w = renderWindowFor(center, est);
        expect(w.startTime).toBe(Date.parse('2027-01-07T05:00:00Z'));
        expect(w.endTime).toBe(Date.parse('2027-01-15T05:00:00Z'));
    });
    it('needs a re-window within 1.5 viewport widths of an edge', () => {
        const w = { startTime: 0, endTime: 100 * MS_PER_HOUR };
        expect(needsRewindow(w, 50 * MS_PER_HOUR, 300)).toBe(false);
        expect(needsRewindow(w, 29 * MS_PER_HOUR, 300)).toBe(true);
        expect(needsRewindow(w, 71 * MS_PER_HOUR, 300)).toBe(true);
    });
});
