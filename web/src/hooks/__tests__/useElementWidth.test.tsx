import React, { useState } from 'react';
import { act, render, screen } from '@testing-library/react';
import { useElementWidth } from '../useElementWidth';

function Harness({ fallback }: { fallback?: number }) {
    const [el, setEl] = useState<HTMLDivElement | null>(null);
    const width = useElementWidth(el, fallback);
    return (
        <div ref={setEl}>
            <span data-testid="w">{width}</span>
        </div>
    );
}

const shown = () => Number(screen.getByTestId('w').textContent);

describe('useElementWidth', () => {
    const original = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    afterEach(() => {
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver = original;
        jest.restoreAllMocks();
    });

    it('reads clientWidth once when ResizeObserver is missing', () => {
        delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
        jest.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(320);
        render(<Harness />);
        expect(shown()).toBe(320);
    });

    it('falls back when clientWidth is 0', () => {
        delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
        jest.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(0);
        render(<Harness fallback={640} />);
        expect(shown()).toBe(640);
    });

    it('tracks resizes with ResizeObserver and disconnects on unmount', () => {
        let width = 300;
        jest.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => width);
        let notify: (() => void) | null = null;
        const disconnect = jest.fn();
        const observe = jest.fn();
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
            constructor(cb: () => void) {
                notify = cb;
            }
            observe = observe;
            disconnect = disconnect;
        };
        const { unmount } = render(<Harness />);
        expect(shown()).toBe(300);
        expect(observe).toHaveBeenCalledTimes(1);

        width = 500;
        act(() => notify?.());
        expect(shown()).toBe(500);

        unmount();
        expect(disconnect).toHaveBeenCalled();
    });
});
