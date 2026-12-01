import {
    estimateVelocity,
    predictStopDistance,
    releaseVelocity,
    stepGlide,
} from '@/utils/momentum';

describe('momentum', () => {
    it('estimates velocity from the last 100 ms only', () => {
        const s = [
            { t: 0, x: 0 },
            { t: 500, x: 0 },
            { t: 550, x: 50 },
            { t: 600, x: 100 },
        ];
        expect(estimateVelocity(s)).toBeCloseTo(1); // 100 px over 100 ms
        expect(estimateVelocity([{ t: 0, x: 0 }])).toBe(0);
    });

    it('returns 0 when the window collapses to a single sample', () => {
        expect(
            estimateVelocity([
                { t: 0, x: 0 },
                { t: 500, x: 40 },
            ]),
        ).toBe(0);
        expect(
            estimateVelocity([
                { t: 10, x: 0 },
                { t: 10, x: 5 },
            ]),
        ).toBe(0);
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
        expect(
            releaseVelocity(1.5, { velocity: 2, endedAt: 1000 }, 1200),
        ).toBeCloseTo(4.5);
    });

    it('opposite direction or a stale prior glide resets to native', () => {
        expect(
            releaseVelocity(-1.5, { velocity: 2, endedAt: 1000 }, 1100),
        ).toBe(-1.5);
        expect(
            releaseVelocity(1.5, { velocity: 2, endedAt: 1000 }, 1400),
        ).toBe(1.5);
    });

    it('chained velocity is capped', () => {
        expect(releaseVelocity(2, { velocity: 20, endedAt: 0 }, 100)).toBe(25);
        expect(releaseVelocity(-2, { velocity: -20, endedAt: 0 }, 100)).toBe(
            -25,
        );
    });

    it('glide steps are frame-rate independent', () => {
        const a1 = stepGlide(2, 16);
        const a2 = stepGlide(a1.velocity, 16);
        const b = stepGlide(2, 32);
        expect(a1.dx + a2.dx).toBeCloseTo(b.dx, 9);
        expect(a2.velocity).toBeCloseTo(b.velocity, 9);
    });

    it('glide stops below the minimum speed', () => {
        expect(stepGlide(0.021, 16).done).toBe(true);
        expect(stepGlide(2, 16).done).toBe(false);
    });

    it('predicted stop matches the summed glide within 1%', () => {
        let v = 10;
        let total = 0;
        let r;
        do {
            r = stepGlide(v, 4);
            total += r.dx;
            v = r.velocity;
        } while (!r.done);
        expect(
            Math.abs(total - predictStopDistance(10)) /
                predictStopDistance(10),
        ).toBeLessThan(0.01);
        expect(predictStopDistance(-2)).toBeCloseTo(-predictStopDistance(2));
    });
});
