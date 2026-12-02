import React from 'react';
import { render, screen } from '@testing-library/react';
import MoonIcon, { moonLitPath } from '../MoonIcon';

const flags = (d: string) => {
    const arcs = [...d.matchAll(/A([\d.]+),([\d.]+) 0 0 (\d)/g)];
    return arcs.map((m) => ({ rx: parseFloat(m[1]), sweep: m[3] }));
};

describe('moonLitPath', () => {
    it('returns null for a new moon', () => {
        expect(moonLitPath(0, 0, 10, 0.005, true)).toBeNull();
    });
    it('has full-radius terminator at fraction 1 and zero at 0.5', () => {
        expect(flags(moonLitPath(0, 0, 10, 1, true)!)[1].rx).toBe(10);
        expect(flags(moonLitPath(0, 0, 10, 0.5, true)!)[1].rx).toBe(0);
    });
    it('uses the right sweep flags for crescents and gibbous moons', () => {
        const sweeps = (f: number, r: boolean) => flags(moonLitPath(0, 0, 10, f, r)!).map((a) => a.sweep);
        expect(sweeps(0.2, true)).toEqual(['1', '0']);
        expect(sweeps(0.8, true)).toEqual(['1', '1']);
        expect(sweeps(0.2, false)).toEqual(['0', '1']);
        expect(sweeps(0.8, false)).toEqual(['0', '0']);
    });
});

describe('MoonIcon', () => {
    const renderIcon = (props = {}) =>
        render(
            <svg>
                <MoonIcon cx={20} cy={26} r={10} fraction={0.5} litRight {...props} />
            </svg>,
        );
    it('has no crown or tag by default', () => {
        renderIcon();
        expect(screen.queryByTestId('moon-crown')).toBeNull();
        expect(screen.queryByTestId('moon-tag')).toBeNull();
    });
    it('renders a crown for king tides', () => {
        renderIcon({ king: true });
        expect(screen.getByTestId('moon-crown')).toBeInTheDocument();
    });
    it('renders P and A tags with their colors', () => {
        const { unmount } = renderIcon({ tag: 'P' });
        const p = screen.getByTestId('moon-tag');
        expect(p.textContent).toBe('P');
        expect(p.querySelector('rect')!.getAttribute('fill')).toBe('#1565C0');
        unmount();
        renderIcon({ tag: 'A' });
        expect(screen.getByTestId('moon-tag').querySelector('rect')!.getAttribute('fill')).toBe('#546E7A');
    });
});
