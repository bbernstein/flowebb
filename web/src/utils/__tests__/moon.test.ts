import type { ApsisKind, PhaseEvent, PhaseKind } from '@/utils/moon';
import {
    KING_TIDE_KM,
    isKingTide,
    moonApsisEvents,
    moonDistanceKm,
    moonIllumination,
    moonPhaseEvents,
    nextApsis,
} from '@/utils/moon';

const utc = (y: number, mo: number, d: number, h: number, mi: number): number =>
    Date.UTC(y, mo - 1, d, h, mi);
const MIN = 60_000;

// USNO principal phases for December 2026, in UT
// (aa.usno.navy.mil/api/moon/phases/year?year=2026).
const PHASES: [PhaseKind, number][] = [
    ['last', utc(2026, 12, 1, 6, 8)],
    ['new', utc(2026, 12, 9, 0, 52)],
    ['first', utc(2026, 12, 17, 5, 42)],
    ['full', utc(2026, 12, 24, 1, 28)],
    ['last', utc(2026, 12, 30, 18, 59)],
];

// Espenak perigee/apogee table, in GMT
// (astropixels.com/ephemeris/moon/moonperap2001.html).
const APSIDES: [ApsisKind, number, number][] = [
    ['apogee', utc(2026, 11, 13, 17, 50), 405_619],
    ['perigee', utc(2026, 11, 25, 20, 58), 359_348],
    ['apogee', utc(2026, 12, 11, 6, 46), 406_421],
    ['perigee', utc(2026, 12, 24, 8, 30), 356_650],
    ['apogee', utc(2027, 1, 7, 8, 10), 406_610],
    ['perigee', utc(2027, 1, 21, 21, 49), 357_285],
];

const decPhases = moonPhaseEvents(utc(2026, 12, 1, 0, 0), utc(2027, 1, 1, 0, 0));
const decNew = decPhases[1];
const decFirst = decPhases[2];
const decFull = decPhases[3];

describe('moonPhaseEvents', () => {
    it('matches the USNO December 2026 phases within 5 minutes', () => {
        expect(decPhases).toHaveLength(PHASES.length);
        decPhases.forEach((e, i) => {
            const [kind, t] = PHASES[i];
            expect(e.kind).toBe(kind);
            expect(Math.abs(e.t - t)).toBeLessThanOrEqual(5 * MIN);
        });
    });

    it('returns events in ascending order with their distance', () => {
        for (let i = 1; i < decPhases.length; i++) {
            expect(decPhases[i].t).toBeGreaterThan(decPhases[i - 1].t);
        }
        decPhases.forEach((e) => expect(e.distanceKm).toBe(moonDistanceKm(e.t)));
    });

    it('uses a half-open range [start, end)', () => {
        const inside = moonPhaseEvents(decFull.t, decFull.t + 1);
        expect(inside).toHaveLength(1);
        expect(inside[0]).toEqual(decFull);
        expect(moonPhaseEvents(decFull.t - 1000, decFull.t)).toEqual([]);
    });

    it('returns nothing for an empty range', () => {
        expect(moonPhaseEvents(decFull.t, decFull.t)).toEqual([]);
    });
});

describe('moonApsisEvents', () => {
    const events = moonApsisEvents(utc(2026, 11, 1, 0, 0), utc(2027, 2, 1, 0, 0));

    it('matches the Espenak perigee/apogee times and distances', () => {
        expect(events).toHaveLength(APSIDES.length);
        events.forEach((e, i) => {
            const [kind, t, km] = APSIDES[i];
            expect(e.kind).toBe(kind);
            const tol = kind === 'perigee' ? 35 * MIN : 15 * MIN;
            expect(Math.abs(e.t - t)).toBeLessThanOrEqual(tol);
            expect(Math.abs(e.distanceKm - km)).toBeLessThanOrEqual(300);
        });
    });

    it('returns events in ascending order', () => {
        for (let i = 1; i < events.length; i++) {
            expect(events[i].t).toBeGreaterThan(events[i - 1].t);
        }
    });

    it('uses a half-open range [start, end)', () => {
        const e = events[3];
        expect(moonApsisEvents(e.t, e.t + 1)).toEqual([e]);
        expect(moonApsisEvents(e.t - 1000, e.t)).toEqual([]);
    });

    it('returns nothing for an empty range', () => {
        expect(moonApsisEvents(events[3].t, events[3].t)).toEqual([]);
    });
});

describe('moonDistanceKm', () => {
    it.each(APSIDES)('is within 300 km of the listed %s distance', (_kind, t, km) => {
        expect(Math.abs(moonDistanceKm(t) - km)).toBeLessThanOrEqual(300);
    });
});

describe('moonIllumination', () => {
    it('is fully lit at the full moon', () => {
        const { fraction, phase } = moonIllumination(decFull.t);
        expect(fraction).toBeGreaterThan(0.99);
        expect(Math.abs(phase - 0.5)).toBeLessThan(0.01);
    });

    it('is dark at the new moon', () => {
        expect(moonIllumination(decNew.t).fraction).toBeLessThan(0.01);
    });

    it('is half lit at first quarter', () => {
        const { fraction, phase } = moonIllumination(decFirst.t);
        expect(Math.abs(fraction - 0.5)).toBeLessThan(0.02);
        expect(Math.abs(phase - 0.25)).toBeLessThan(0.01);
    });

    it('reports a waxing gibbous phase between first quarter and full', () => {
        const { phase } = moonIllumination(utc(2026, 12, 20, 12, 0));
        expect(phase > 0.5 && phase < 0.75).toBe(false);
        expect(phase > 0.25 && phase < 0.5).toBe(true);
    });

    it('keeps phase within [0, 1)', () => {
        for (let t = utc(2026, 12, 1, 0, 0); t < utc(2027, 1, 1, 0, 0); t += 6 * 60 * MIN) {
            const { fraction, phase } = moonIllumination(t);
            expect(phase).toBeGreaterThanOrEqual(0);
            expect(phase).toBeLessThan(1);
            expect(fraction).toBeGreaterThanOrEqual(0);
            expect(fraction).toBeLessThanOrEqual(1);
        }
    });
});

describe('nextApsis', () => {
    it('finds the Dec 24 perigee after Dec 18', () => {
        const next = nextApsis(utc(2026, 12, 18, 20, 0));
        expect(next.kind).toBe('perigee');
        expect(Math.abs(next.t - utc(2026, 12, 24, 8, 30))).toBeLessThanOrEqual(35 * MIN);
    });

    it('is strictly after t', () => {
        const perigee = nextApsis(utc(2026, 12, 18, 20, 0));
        const next = nextApsis(perigee.t);
        expect(next.kind).toBe('apogee');
        expect(Math.abs(next.t - utc(2027, 1, 7, 8, 10))).toBeLessThanOrEqual(15 * MIN);
    });
});

describe('isKingTide', () => {
    it('exports the king-tide distance threshold', () => {
        expect(KING_TIDE_KM).toBe(361_000);
    });

    it('is true for the Dec 24 full moon near perigee', () => {
        expect(isKingTide(decFull)).toBe(true);
    });

    it('is false for the Dec 9 new moon near apogee', () => {
        expect(isKingTide(decNew)).toBe(false);
    });

    it.each([
        ['May', utc(2026, 5, 16, 20, 1), utc(2026, 5, 1, 0, 0), utc(2026, 6, 1, 0, 0)],
        ['June', utc(2026, 6, 15, 2, 54), utc(2026, 6, 1, 0, 0), utc(2026, 7, 1, 0, 0)],
    ])('is true for the %s 2026 perigean new moon', (_month, expected, start, end) => {
        const news = moonPhaseEvents(start, end).filter((e) => e.kind === 'new');
        expect(news).toHaveLength(1);
        expect(Math.abs(news[0].t - expected)).toBeLessThanOrEqual(5 * MIN);
        expect(isKingTide(news[0])).toBe(true);
    });

    it.each<PhaseKind>(['first', 'last'])('is false for a %s quarter, even when close', (kind) => {
        const e: PhaseEvent = { t: decFull.t, kind, distanceKm: 350_000 };
        expect(isKingTide(e)).toBe(false);
    });
});
