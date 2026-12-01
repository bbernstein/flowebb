import React, { useRef } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MS_PER_HOUR } from '@/utils/chartScale';
import { PanCallbacks, PanController } from '@/utils/panController';
import { useChartPan } from '@/hooks/useChartPan';

// jsdom has no PointerEvent.
class FakePointerEvent extends MouseEvent {
    pointerId: number;
    isPrimary: boolean;
    pointerType: string;
    constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 1;
        this.isPrimary = init.isPrimary ?? true;
        this.pointerType = init.pointerType ?? 'mouse';
    }
}

const NOW = Date.UTC(2026, 10, 30, 12, 0, 0);

const makeCallbacks = (): jest.Mocked<PanCallbacks> => ({
    onMove: jest.fn(),
    onSettle: jest.fn(),
    onGlideTarget: jest.fn(),
    onDragStart: jest.fn(),
    onFollowingChange: jest.fn(),
});

let latest: { controller: PanController; following: boolean } | null = null;

function Harness({
    resetKey,
    cb,
    show = true,
}: {
    resetKey: string | null;
    cb: PanCallbacks;
    show?: boolean;
}) {
    const ref = useRef<HTMLDivElement>(null);
    latest = useChartPan(ref, resetKey, cb);
    return (
        <>
            {show && <div ref={ref} data-testid="vp" tabIndex={0} />}
            <span data-testid="following">{String(latest.following)}</span>
        </>
    );
}

const viewport = (): HTMLElement => {
    const el = screen.getByTestId('vp');
    el.setPointerCapture = jest.fn();
    el.releasePointerCapture = jest.fn();
    el.hasPointerCapture = jest.fn(() => true);
    return el;
};

describe('useChartPan', () => {
    const originalPointerEvent = window.PointerEvent;

    beforeAll(() => {
        (window as unknown as { PointerEvent: unknown }).PointerEvent = FakePointerEvent;
    });
    afterAll(() => {
        (window as unknown as { PointerEvent: unknown }).PointerEvent = originalPointerEvent;
    });
    beforeEach(() => {
        jest.spyOn(Date, 'now').mockReturnValue(NOW);
        latest = null;
    });
    afterEach(() => jest.restoreAllMocks());

    it('creates a controller centered on now, following', () => {
        render(<Harness resetKey="a" cb={makeCallbacks()} />);
        expect(latest?.controller.center).toBe(NOW);
        expect(latest?.following).toBe(true);
    });

    it('drags with the primary pointer, captures it, and mirrors following', () => {
        const cb = makeCallbacks();
        render(<Harness resetKey="a" cb={cb} />);
        const el = viewport();

        fireEvent.pointerDown(el, { pointerId: 7, clientX: 100, button: 0 });
        // A second touch while one is active is ignored.
        fireEvent.pointerDown(el, { pointerId: 8, clientX: 300, isPrimary: false });
        fireEvent.pointerMove(el, { pointerId: 8, clientX: 0 });
        expect(cb.onMove).not.toHaveBeenCalled();

        fireEvent.pointerMove(el, { pointerId: 7, clientX: 115 });
        expect(el.setPointerCapture).toHaveBeenCalledWith(7);
        expect(cb.onDragStart).toHaveBeenCalledTimes(1);
        expect(cb.onMove).toHaveBeenLastCalledWith(NOW - MS_PER_HOUR);
        expect(screen.getByTestId('following')).toHaveTextContent('false');
        expect(cb.onFollowingChange).toHaveBeenCalledWith(false);

        fireEvent.pointerMove(el, { pointerId: 7, clientX: 130 });
        expect(el.setPointerCapture).toHaveBeenCalledTimes(1);

        fireEvent.pointerUp(el, { pointerId: 7, clientX: 130 });
        expect(el.releasePointerCapture).toHaveBeenCalledWith(7);
        expect(latest?.controller.isDragging()).toBe(false);
    });

    it('ignores non-left mouse buttons and handles pointercancel', () => {
        const cb = makeCallbacks();
        render(<Harness resetKey="a" cb={cb} />);
        const el = viewport();

        fireEvent.pointerDown(el, { pointerId: 1, clientX: 100, button: 2 });
        fireEvent.pointerMove(el, { pointerId: 1, clientX: 200 });
        expect(cb.onMove).not.toHaveBeenCalled();

        fireEvent.pointerDown(el, { pointerId: 2, clientX: 100, button: 0 });
        fireEvent.pointerMove(el, { pointerId: 2, clientX: 130 });
        fireEvent.pointerCancel(el, { pointerId: 2 });
        expect(latest?.controller.isDragging()).toBe(false);
        expect(cb.onSettle).toHaveBeenCalledTimes(1);
        expect(el.releasePointerCapture).toHaveBeenCalledWith(2);
    });

    it('prevents default only for consumed wheel and handled keys', () => {
        const cb = makeCallbacks();
        render(<Harness resetKey="a" cb={cb} />);
        const el = viewport();

        expect(fireEvent.wheel(el, { deltaX: 30, deltaY: 0 })).toBe(false);
        expect(cb.onMove).toHaveBeenLastCalledWith(NOW + 2 * MS_PER_HOUR);
        expect(fireEvent.wheel(el, { deltaX: 0, deltaY: 30 })).toBe(true);
        expect(fireEvent.wheel(el, { deltaX: 30, ctrlKey: true })).toBe(true);
        // Line-mode deltas (Firefox) are scaled to pixels.
        cb.onMove.mockClear();
        fireEvent.wheel(el, { deltaX: 1, deltaMode: 1 });
        expect(cb.onMove).toHaveBeenLastCalledWith(
            NOW + 2 * MS_PER_HOUR + (16 / 15) * MS_PER_HOUR,
        );

        expect(fireEvent.keyDown(el, { key: 'ArrowRight' })).toBe(false);
        expect(fireEvent.keyDown(el, { key: 'x' })).toBe(true);
        expect(fireEvent.keyDown(el, { key: 'ArrowLeft', metaKey: true })).toBe(true);
    });

    it('reads callbacks through a ref, so new closures keep the controller', () => {
        const first = makeCallbacks();
        const { rerender } = render(<Harness resetKey="a" cb={first} />);
        const controller = latest?.controller;
        const second = makeCallbacks();
        rerender(<Harness resetKey="a" cb={second} />);
        expect(latest?.controller).toBe(controller);
        fireEvent.wheel(viewport(), { deltaX: 15 });
        expect(second.onMove).toHaveBeenCalled();
        expect(first.onMove).not.toHaveBeenCalled();
    });

    it('recreates and disposes the controller when resetKey changes, and on unmount', () => {
        const cb = makeCallbacks();
        const { rerender, unmount } = render(<Harness resetKey="a" cb={cb} />);
        const old = latest!.controller;
        fireEvent.wheel(viewport(), { deltaX: 15 });
        expect(latest?.following).toBe(false);
        const disposeOld = jest.spyOn(old, 'dispose');

        jest.spyOn(Date, 'now').mockReturnValue(NOW + 1_000);
        rerender(<Harness resetKey="b" cb={cb} />);
        expect(disposeOld).toHaveBeenCalled();
        const fresh = latest!.controller;
        expect(fresh).not.toBe(old);
        expect(fresh.center).toBe(NOW + 1_000);
        expect(latest?.following).toBe(true);

        // Events reach only the new controller.
        cb.onMove.mockClear();
        fireEvent.wheel(viewport(), { deltaX: 15 });
        expect(fresh.center).toBe(NOW + 1_000 + MS_PER_HOUR);
        expect(old.center).toBe(NOW + MS_PER_HOUR);

        const disposeFresh = jest.spyOn(fresh, 'dispose');
        unmount();
        expect(disposeFresh).toHaveBeenCalled();
    });

    it('attaches listeners once the viewport mounts later', () => {
        const cb = makeCallbacks();
        const { rerender } = render(<Harness resetKey="a" cb={cb} show={false} />);
        rerender(<Harness resetKey="a" cb={cb} show />);
        expect(fireEvent.wheel(viewport(), { deltaX: 15 })).toBe(false);
        expect(cb.onMove).toHaveBeenCalled();
    });

    it('drives glides with requestAnimationFrame', () => {
        jest.useFakeTimers();
        try {
            const cb = makeCallbacks();
            render(<Harness resetKey="a" cb={cb} />);
            const el = viewport();
            let t = 0;
            jest.spyOn(performance, 'now').mockImplementation(() => t);
            fireEvent.pointerDown(el, { pointerId: 1, clientX: 0, button: 0 });
            for (let i = 1; i <= 10; i++) {
                t += 10;
                fireEvent.pointerMove(el, { pointerId: 1, clientX: i * 20 });
            }
            fireEvent.pointerUp(el, { pointerId: 1, clientX: 200 });
            expect(cb.onGlideTarget).toHaveBeenCalledTimes(1);
            const moves = cb.onMove.mock.calls.length;
            act(() => {
                for (let i = 0; i < 400; i++) {
                    t += 16;
                    jest.advanceTimersByTime(16);
                }
            });
            expect(cb.onMove.mock.calls.length).toBeGreaterThan(moves);
            expect(cb.onSettle).toHaveBeenCalledTimes(1);
        } finally {
            jest.useRealTimers();
        }
    });
});
