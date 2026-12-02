import { closeness, moonRadius, moonDaysFor } from '@/utils/moonDays';
import { stationMidnightOf, stationNoonOf, addDays, dayKeysBetween } from '@/utils/tideDays';
import { OffsetLookup } from '@/utils/dateTime';

const PST: OffsetLookup = () => -28_800;

const daysFor = (from: string, to: string, off: OffsetLookup) =>
    dayKeysBetween(from, to).map((key) => ({
        key,
        start: stationMidnightOf(key, off),
        end: stationMidnightOf(addDays(key, 1), off),
    }));

describe('closeness and moonRadius', () => {
    it('is clamped and linear', () => {
        expect(closeness(406_700)).toBe(0);
        expect(closeness(500_000)).toBe(0);
        expect(closeness(356_500)).toBe(1);
        expect(closeness(300_000)).toBe(1);
        expect(closeness(381_600)).toBeCloseTo(0.5, 3);
        expect(moonRadius(406_700)).toBe(8);
        expect(moonRadius(356_500)).toBe(12);
    });
});

describe('moonDaysFor', () => {
    it('returns [] for no days', () => {
        expect(moonDaysFor([], PST)).toEqual([]);
    });

    it('finds the full moon on Dec 23 (PST) as a king tide', () => {
        const out = moonDaysFor(daysFor('2026-12-18', '2026-12-24', PST), PST);
        const fulls = out.filter((d) => d.phase?.kind === 'full');
        expect(fulls).toHaveLength(1);
        const d = fulls[0];
        expect(d.key).toBe('2026-12-23');
        expect(d.king).toBe(true);
        expect(d.ref).toBe(d.phase!.t);
        expect(d.fraction).toBeGreaterThan(0.99);
        const plain = out.find((x) => x.key === '2026-12-20')!;
        expect(plain.phase).toBeNull();
        expect(plain.apsis).toBeNull();
        expect(plain.noon).toBe(stationNoonOf('2026-12-20', PST));
        expect(plain.ref).toBe(plain.noon);
    });

    it('radii increase day by day toward perigee', () => {
        const out = moonDaysFor(daysFor('2026-12-18', '2026-12-23', PST), PST);
        for (let i = 1; i < out.length; i++) {
            expect(out[i].radius).toBeGreaterThan(out[i - 1].radius);
        }
    });

    it('assigns apogee to Dec 10 and uses it as ref', () => {
        const out = moonDaysFor(daysFor('2026-12-09', '2026-12-11', PST), PST);
        const d = out.find((x) => x.key === '2026-12-10')!;
        expect(d.apsis?.kind).toBe('apogee');
        expect(d.ref).toBe(d.apsis!.t);
        expect(out.filter((x) => x.key !== '2026-12-10').every((x) => x.apsis === null)).toBe(true);
    });

    it('puts an event exactly at midnight on the later day only', () => {
        const full = moonDaysFor(daysFor('2026-12-23', '2026-12-23', PST), PST)[0].phase!;
        const out = moonDaysFor(
            [
                { key: '2026-12-22', start: full.t - 86_400_000, end: full.t },
                { key: '2026-12-23', start: full.t, end: full.t + 86_400_000 },
            ],
            PST,
        );
        expect(out[0].phase).toBeNull();
        expect(out[1].phase?.t).toBe(full.t);
        expect(out[0].noon).toBe(stationNoonOf('2026-12-22', PST));
        expect(out[1].noon).toBe(stationNoonOf('2026-12-23', PST));
        expect(out.every((d) => Number.isFinite(d.noon))).toBe(true);
    });

    it('handles the 25-hour DST day', () => {
        const dst: OffsetLookup = (t) => (t < Date.UTC(2026, 10, 1, 9, 0) ? -25_200 : -28_800);
        const days = daysFor('2026-10-31', '2026-11-02', dst);
        const d = days.find((x) => x.key === '2026-11-01')!;
        expect(d.end - d.start).toBe(25 * 3_600_000);
        const out = moonDaysFor(days, dst);
        const m = out.find((x) => x.key === '2026-11-01')!;
        expect(m.noon).toBe(stationNoonOf('2026-11-01', dst));
        expect(m.phase?.kind).toBe('last');
        expect(Math.abs(m.phase!.t - Date.UTC(2026, 10, 1, 20, 28))).toBeLessThan(10 * 60_000);
    });

    it('looks beyond the window for events near the edges', () => {
        const out = moonDaysFor(daysFor('2026-12-23', '2026-12-23', PST), PST);
        expect(out).toHaveLength(1);
        expect(out[0].phase?.kind).toBe('full');
        expect(out[0].king).toBe(true);
    });
});
