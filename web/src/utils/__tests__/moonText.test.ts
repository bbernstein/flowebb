import {
    PHASE_TEXT,
    phaseNameAt,
    formatKm,
    relativeDay,
    moonTitle,
    kingTideText,
    trendText,
    moonAriaLabel,
} from '@/utils/moonText';
import { MoonDay } from '@/utils/moonDays';
import { ApsisEvent, PhaseEvent } from '@/utils/moon';
import { stationNoonOf } from '@/utils/tideDays';
import { OffsetLookup } from '@/utils/dateTime';

const PST: OffsetLookup = () => -28_800;
const full = { t: Date.UTC(2026, 11, 24, 1, 28), kind: 'full', distanceKm: 356_812 } as PhaseEvent;
const peri = { t: Date.UTC(2026, 11, 24, 8, 30), kind: 'perigee', distanceKm: 356_650 } as ApsisEvent;
const kingDay: MoonDay = {
    key: '2026-12-23',
    noon: stationNoonOf('2026-12-23', PST),
    ref: full.t,
    cycle: 0.5,
    fraction: 1,
    waxing: false,
    distanceKm: 356_812,
    radius: 12,
    phase: full,
    apsis: null,
    king: true,
};
const plainDay = (key: string, extra: Partial<MoonDay> = {}): MoonDay => ({
    ...kingDay,
    key,
    noon: stationNoonOf(key, PST),
    ref: stationNoonOf(key, PST),
    cycle: 0.32,
    fraction: 0.8,
    waxing: true,
    distanceKm: 380_000,
    radius: 9,
    phase: null,
    apsis: null,
    king: false,
    ...extra,
});

describe('moonText', () => {
    it('has phase text', () => {
        expect(PHASE_TEXT.new).toEqual({ label: 'New', short: 'N', name: 'New moon' });
        expect(PHASE_TEXT.first).toEqual({ label: '1st Q', short: '1Q', name: 'First quarter' });
        expect(PHASE_TEXT.full).toEqual({ label: 'Full', short: 'F', name: 'Full moon' });
        expect(PHASE_TEXT.last).toEqual({ label: '3rd Q', short: '3Q', name: 'Last quarter' });
    });

    it('titles', () => {
        expect(moonTitle(kingDay, PST)).toEqual({ name: 'Full moon', when: 'Wed Dec 23, 05:28 PM' });
        expect(moonTitle(plainDay('2026-12-18'), PST)).toEqual({
            name: 'Waxing gibbous',
            when: 'Fri Dec 18',
        });
    });

    it('names phases', () => {
        expect(phaseNameAt(0.1)).toBe('Waxing crescent');
        expect(phaseNameAt(0.3)).toBe('Waxing gibbous');
        expect(phaseNameAt(0.6)).toBe('Waning gibbous');
        expect(phaseNameAt(0.9)).toBe('Waning crescent');
    });

    it('king tide text', () => {
        expect(kingTideText('full')).toBe(
            '♛ King tide: full moon near perigee. Expect extra-high highs and extra-low lows over the next ~3 days.',
        );
        expect(kingTideText('new')).toContain('new moon near perigee');
    });

    it('formats km', () => {
        expect(formatKm(380_412)).toBe('380,400 km');
    });

    it('relative day', () => {
        expect(relativeDay('2026-12-23', '2026-12-23')).toBe('today');
        expect(relativeDay('2026-12-23', '2026-12-24')).toBe('tomorrow');
        expect(relativeDay('2026-12-18', '2026-12-24')).toBe('in 6 days');
    });

    it('trend text', () => {
        expect(trendText(kingDay, peri, PST)).toBe('↘ Getting closer · perigee Thu Dec 24 (tomorrow)');
        const apo = { kind: 'apogee', t: Date.UTC(2026, 11, 11, 6, 46), distanceKm: 406_000 } as ApsisEvent;
        expect(trendText(plainDay('2026-12-09'), apo, PST)).toBe(
            '↗ Moving away · apogee Thu Dec 10 (tomorrow)',
        );
    });

    it('apsis day text', () => {
        const d = plainDay('2026-12-24', { apsis: peri });
        expect(trendText(d, peri, PST)).toBe('Closest point (perigee) today at 12:30 AM');
        const apo = { kind: 'apogee', t: Date.UTC(2026, 11, 24, 8, 30), distanceKm: 406_000 } as ApsisEvent;
        expect(trendText(plainDay('2026-12-24', { apsis: apo }), apo, PST)).toMatch(
            /^Farthest point \(apogee\) today at /,
        );
    });

    it('aria label', () => {
        expect(moonAriaLabel(kingDay, peri, PST)).toBe(
            'Full moon, Wed Dec 23, 05:28 PM, 100% lit, king tide, 356,800 km, getting closer, perigee Thu Dec 24 (tomorrow)',
        );
        const d = plainDay('2026-12-24', { apsis: peri });
        expect(moonAriaLabel(d, peri, PST).endsWith('closest point (perigee) at 12:30 AM')).toBe(true);
        expect(moonAriaLabel(d, peri, PST)).toContain(`${Math.round(d.fraction * 100)}% lit`);
    });
});
