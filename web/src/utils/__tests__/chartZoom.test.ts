import { MS_PER_HOUR } from '../chartScale';
import {
    centerForAnchor,
    clampScale,
    minPxPerHour,
    tickIntervalFor,
    timeAtX,
    shortDayLabels,
    WHEEL_ZOOM_K,
    WHEEL_ZOOM_MAX_DELTA,
    wheelZoomFactor,
    zoomAround,
} from '../chartZoom';

describe('chartZoom', () => {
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
        [0, 15, 3],
        [150, 15, 3],
        [300, 15, 3],
        [40, 2, 15],
        [260, 15, 2],
    ])('zoomAround keeps the anchor time at x=%d (%d -> %d px/h)', (x, oldS, newS) => {
        const c = Date.UTC(2026, 11, 1, 12);
        const anchorTime = timeAtX(c, x, 300, oldS);
        const next = zoomAround(c, x, 300, oldS, newS);
        expect(timeAtX(next, x, 300, newS)).toBeCloseTo(anchorTime, -1);
        expect(centerForAnchor(anchorTime, x, 300, newS)).toBeCloseTo(next, -1);
    });
    it('zoomAround at the viewport center leaves the center unchanged', () => {
        const c = 1_000_000_000;
        expect(zoomAround(c, 150, 300, 15, 2)).toBeCloseTo(c);
    });
    it('wheelZoomFactor: notch = 1.2x, sign, clamp', () => {
        expect(wheelZoomFactor(100)).toBeCloseTo(1 / 1.2);
        expect(wheelZoomFactor(-100)).toBeCloseTo(1.2);
        expect(wheelZoomFactor(0)).toBe(1);
        expect(wheelZoomFactor(10_000)).toBeCloseTo(1 / 1.2);
        expect(wheelZoomFactor(-10_000)).toBeCloseTo(1.2);
    });
    it('wheelZoomFactor: small trackpad-pinch deltas zoom proportionally', () => {
        expect(WHEEL_ZOOM_K).toBe(0.01);
        expect(WHEEL_ZOOM_MAX_DELTA).toBeCloseTo(Math.log(1.2) / 0.01);
        expect(wheelZoomFactor(-5)).toBeCloseTo(Math.exp(0.05), 10);
        expect(wheelZoomFactor(5)).toBeCloseTo(Math.exp(-0.05), 10);
        // A pinch to 1.1x (deltaY ≈ -100·ln 1.1) zooms 1.1x, not 1.1^0.18.
        expect(wheelZoomFactor(-100 * Math.log(1.1))).toBeCloseTo(1.1, 10);
    });
    it('tickIntervalFor picks 6h, 12h, or none', () => {
        expect(tickIntervalFor(15)).toBe(6 * MS_PER_HOUR);
        expect(tickIntervalFor(13.34)).toBe(6 * MS_PER_HOUR);
        expect(tickIntervalFor(10)).toBe(12 * MS_PER_HOUR);
        expect(tickIntervalFor(6.67)).toBe(12 * MS_PER_HOUR);
        expect(tickIntervalFor(2)).toBeNull();
    });
    it('shortDayLabels below 100 px per day', () => {
        expect(shortDayLabels(15)).toBe(false);
        expect(shortDayLabels(4)).toBe(true);
    });
});
