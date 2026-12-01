import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import MoonRow from '../MoonRow';
import { moonLitPath } from '../MoonIcon';
import { MoonDay } from '@/utils/moonDays';
import { moonAriaLabel } from '@/utils/moonText';
import { nextApsis } from '@/utils/moon';
import { msToPx } from '@/utils/chartScale';
import { MOON_ROW_HEIGHT } from '../tideChartOptions';

// jsdom has no PointerEvent; add one that carries pointerId and pointerType.
beforeAll(() => {
    if (typeof window.PointerEvent === 'undefined') {
        class PointerEventPolyfill extends MouseEvent {
            pointerId: number;
            pointerType: string;
            constructor(type: string, init: PointerEventInit = {}) {
                super(type, init);
                this.pointerId = init.pointerId ?? 0;
                this.pointerType = init.pointerType ?? '';
            }
        }
        (window as unknown as { PointerEvent: unknown }).PointerEvent = PointerEventPolyfill;
    }
});

const DAY = 86_400_000;
const start = Date.UTC(2026, 11, 20, 8);
const offsetAt = () => -8 * 3_600_000;
const mk = (i: number, extra: Partial<MoonDay>): MoonDay => ({
    key: `2026-12-${20 + i}`,
    noon: start + i * DAY + 12 * 3_600_000,
    ref: start + i * DAY + 12 * 3_600_000,
    cycle: 0.3,
    fraction: 0.6,
    waxing: true,
    distanceKm: 380000,
    radius: 10,
    phase: null,
    apsis: null,
    king: false,
    ...extra,
});
const days: MoonDay[] = [
    mk(0, { phase: { t: start + 13 * 3_600_000, kind: 'full', distanceKm: 360000 }, king: true, fraction: 1, radius: 12 }),
    mk(1, { apsis: { t: start + DAY + 13 * 3_600_000, kind: 'perigee', distanceKm: 357000 }, radius: 11 }),
    mk(2, {}),
];

const setup = (over = {}) => {
    const onHover = jest.fn();
    const onTap = jest.fn();
    const utils = render(
        <MoonRow
            days={days}
            windowStart={start}
            pxPerHour={15}
            width={1200}
            short={false}
            southern={false}
            offsetAt={offsetAt}
            onHover={onHover}
            onTap={onTap}
            {...over}
        />,
    );
    return { onHover, onTap, ...utils };
};
const group = (i: number) => document.querySelector(`[data-moon-key="${days[i].key}"]`) as SVGGElement;

describe('MoonRow', () => {
    it('renders one accessible group per day, centered at its noon', () => {
        setup();
        const groups = document.querySelectorAll('[data-moon-key]');
        expect(groups).toHaveLength(3);
        days.forEach((d, i) => {
            const g = group(i);
            expect(g.getAttribute('role')).toBe('img');
            expect(g.getAttribute('aria-label')).toBe(moonAriaLabel(d, nextApsis(d.ref), offsetAt));
            const c = g.querySelector('circle')!;
            expect(parseFloat(c.getAttribute('cx')!)).toBeCloseTo(msToPx(d.noon - start, 15));
            expect(parseFloat(c.getAttribute('r')!)).toBe(d.radius);
        });
    });

    it('labels phases, with short text when short', () => {
        const { unmount } = setup();
        const label = screen.getByText('Full');
        expect(label.getAttribute('fill')).toBe('#9A6B00');
        expect(group(2).querySelector('text')).toBeNull();
        unmount();
        setup({ short: true });
        expect(screen.getByText('F')).toBeInTheDocument();
    });

    it('drops a phase label that would run into the next moon', () => {
        // Week view on a 240 px chart: days are ~34 px apart, so even "F" overlaps.
        const { unmount } = setup({ short: true, pxPerHour: 240 / 168 });
        expect(screen.queryByText('F')).toBeNull();
        expect(group(0).querySelector('text')).toBeNull();
        unmount();
        // A 311 px chart (375 px phone): ~44 px apart, and "F" next to an untagged moon fits.
        setup({ short: true, pxPerHour: 311 / 168 });
        expect(screen.getByText('F')).toBeInTheDocument();
    });

    it('draws a crown only on king days and a tag only on apsis days', () => {
        setup();
        expect(group(0).querySelector('[data-testid="moon-crown"]')).not.toBeNull();
        expect(group(1).querySelector('[data-testid="moon-crown"]')).toBeNull();
        expect(group(1).querySelector('[data-testid="moon-tag"]')!.textContent).toBe('P');
        expect(group(0).querySelector('[data-testid="moon-tag"]')).toBeNull();
        expect(group(2).querySelector('[data-testid="moon-tag"]')).toBeNull();
    });

    it('flips the lit side in the southern hemisphere', () => {
        const litOf = () => group(1).querySelector('path[fill="#FFF3C4"]')!.getAttribute('d');
        const north = setup();
        const n = litOf();
        expect(n).toBe(moonLitPath(msToPx(days[1].noon - start, 15), 26, 11, 0.6, true));
        north.unmount();
        setup({ southern: true });
        expect(litOf()).not.toBe(n);
        expect(litOf()).toBe(moonLitPath(msToPx(days[1].noon - start, 15), 26, 11, 0.6, false));
    });

    it('reports mouse hover', () => {
        const { onHover } = setup();
        fireEvent.pointerEnter(group(0), { pointerType: 'mouse' });
        expect(onHover).toHaveBeenCalledWith(days[0].key);
        fireEvent.pointerLeave(group(0), { pointerType: 'mouse' });
        expect(onHover).toHaveBeenLastCalledWith(null);
    });

    it('taps on touch only when the pointer barely moves', () => {
        const { onTap } = setup();
        fireEvent.pointerDown(group(0), { pointerType: 'touch', pointerId: 1, clientX: 100 });
        fireEvent.pointerUp(group(0), { pointerType: 'touch', pointerId: 1, clientX: 103 });
        expect(onTap).toHaveBeenCalledWith(days[0].key);
        onTap.mockClear();
        fireEvent.pointerDown(group(0), { pointerType: 'touch', pointerId: 1, clientX: 100 });
        fireEvent.pointerUp(group(0), { pointerType: 'touch', pointerId: 1, clientX: 110 });
        expect(onTap).not.toHaveBeenCalled();
        fireEvent.pointerDown(group(0), { pointerType: 'mouse', pointerId: 2, clientX: 100 });
        fireEvent.pointerUp(group(0), { pointerType: 'mouse', pointerId: 2, clientX: 100 });
        expect(onTap).not.toHaveBeenCalled();
    });

    it('does not stop pointer event propagation', () => {
        setup();
        const outer = jest.fn();
        document.body.addEventListener('pointerdown', outer);
        fireEvent.pointerDown(group(0), { pointerType: 'touch', pointerId: 1, clientX: 1 });
        document.body.removeEventListener('pointerdown', outer);
        expect(outer).toHaveBeenCalled();
    });

    it('has the row height and a background', () => {
        setup();
        const svg = screen.getByTestId('moon-row');
        expect(svg.getAttribute('height')).toBe(String(MOON_ROW_HEIGHT));
        expect(svg.querySelector('rect')!.getAttribute('fill')).toBe('#F7F9FC');
    });

    it('draws the bottom line half a pixel inside the row so it is not clipped', () => {
        setup();
        const line = screen.getByTestId('moon-row').querySelector('line')!;
        expect(line.getAttribute('y1')).toBe(String(MOON_ROW_HEIGHT - 0.5));
        expect(line.getAttribute('y2')).toBe(String(MOON_ROW_HEIGHT - 0.5));
    });
});
