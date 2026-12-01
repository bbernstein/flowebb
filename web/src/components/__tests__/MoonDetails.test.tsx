import React from 'react';
import { render, screen } from '@testing-library/react';
import MoonDetails, { GAUGE_WIDTH, MOON_CARD_WIDTH } from '@/components/MoonDetails';
import { MoonDay, closeness } from '@/utils/moonDays';
import { ApsisEvent, PhaseEvent } from '@/utils/moon';
import { kingTideText } from '@/utils/moonText';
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

describe('MoonDetails', () => {
    it('shows title, lit percent, distance, gauge labels and trend', () => {
        render(<MoonDetails day={kingDay} next={peri} offsetAt={PST} left={10} top={20} />);
        const root = screen.getByTestId('moon-details');
        const text = root.textContent ?? '';
        expect(text).toContain('Full moon');
        expect(text).toContain('Wed Dec 23, 05:28 PM');
        expect(text).toContain('100% lit');
        expect(text).toContain('356,800 km');
        expect(text).toContain('Farthest (apogee)');
        expect(text).toContain('Closest (perigee)');
        expect(text).toContain('↘ Getting closer · perigee Thu Dec 24 (tomorrow)');
    });

    it('shows the king line only for king days', () => {
        const { rerender } = render(<MoonDetails day={kingDay} next={peri} offsetAt={PST} left={0} top={0} />);
        expect(screen.getByTestId('moon-details').textContent).toContain(kingTideText('full'));
        rerender(
            <MoonDetails day={{ ...kingDay, king: false, phase: null }} next={peri} offsetAt={PST} left={0} top={0} />,
        );
        expect(screen.getByTestId('moon-details').textContent).not.toContain('King tide');
    });

    it('uses new-moon king text for a new moon', () => {
        const day = { ...kingDay, phase: { ...full, kind: 'new' } as PhaseEvent };
        render(<MoonDetails day={day} next={peri} offsetAt={PST} left={0} top={0} />);
        expect(screen.getByTestId('moon-details').textContent).toContain(kingTideText('new'));
    });

    it('narrows the gauge with the card width', () => {
        render(<MoonDetails day={kingDay} next={peri} offsetAt={PST} left={0} top={0} width={230} />);
        const gaugeWidth = 230 - (MOON_CARD_WIDTH - GAUGE_WIDTH);
        expect(screen.getByTestId('moon-details').querySelector('svg')!.getAttribute('width')).toBe(String(gaugeWidth));
        const cx = Number(screen.getByTestId('moon-gauge-marker').getAttribute('cx'));
        expect(cx).toBeCloseTo(6 + closeness(kingDay.distanceKm) * (gaugeWidth - 12), 6);
    });

    it('places the gauge marker by closeness', () => {
        render(<MoonDetails day={kingDay} next={peri} offsetAt={PST} left={0} top={0} />);
        const cx = Number(screen.getByTestId('moon-gauge-marker').getAttribute('cx'));
        expect(cx).toBeCloseTo(6 + closeness(kingDay.distanceKm) * (GAUGE_WIDTH - 12), 6);
    });

    it('is hidden from assistive tech and positioned', () => {
        render(<MoonDetails day={kingDay} next={peri} offsetAt={PST} left={12} top={34} />);
        const root = screen.getByTestId('moon-details');
        expect(root).toHaveAttribute('aria-hidden', 'true');
        expect(root.style.left).toBe('12px');
        expect(root.style.top).toBe('34px');
    });
});
