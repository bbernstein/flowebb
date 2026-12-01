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
    onZoomStart: jest.fn(),
});

let latest: { controller: PanController; following: boolean } | null = null;

function Harness({
    resetKey,
    cb,
    show = true,
    elKey = 'vp',
}: {
    resetKey: string | null;
    cb: PanCallbacks;
    show?: boolean;
    /** Changing it remounts the viewport element. */
    elKey?: string;
}) {
    const ref = useRef<HTMLDivElement>(null);
    latest = useChartPan(ref, resetKey, cb);
    return (
        <>
            {show && <div key={elKey} ref={ref} data-testid="vp" tabIndex={0} />}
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
        fireEvent.pointerMove(el, { buttons: 1, pointerId: 8, clientX: 0 });
        expect(cb.onMove).not.toHaveBeenCalled();

        fireEvent.pointerMove(el, { buttons: 1, pointerId: 7, clientX: 115 });
        expect(el.setPointerCapture).toHaveBeenCalledWith(7);
        expect(cb.onDragStart).toHaveBeenCalledTimes(1);
        expect(cb.onMove).toHaveBeenLastCalledWith(NOW - MS_PER_HOUR);
        expect(screen.getByTestId('following')).toHaveTextContent('false');
        expect(cb.onFollowingChange).toHaveBeenCalledWith(false);

        fireEvent.pointerMove(el, { buttons: 1, pointerId: 7, clientX: 130 });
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
        fireEvent.pointerMove(el, { buttons: 1, pointerId: 1, clientX: 200 });
        expect(cb.onMove).not.toHaveBeenCalled();

        fireEvent.pointerDown(el, { pointerId: 2, clientX: 100, button: 0 });
        fireEvent.pointerMove(el, { buttons: 1, pointerId: 2, clientX: 130 });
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
        expect(fireEvent.wheel(el, { deltaX: 30, ctrlKey: true })).toBe(false); // consumed for zoom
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

    it('a mouse released outside before the threshold, then hovering back, does not drag', () => {
        const cb = makeCallbacks();
        render(<Harness resetKey="a" cb={cb} />);
        const el = viewport();

        fireEvent.pointerDown(el, { pointerId: 1, clientX: 100, button: 0, buttons: 1 });
        // The release happened outside the viewport and was never delivered.
        // Hovering back with no button held:
        fireEvent.pointerMove(el, { pointerId: 1, clientX: 300, buttons: 0 });
        fireEvent.pointerMove(el, { pointerId: 1, clientX: 400, buttons: 0 });
        expect(cb.onDragStart).not.toHaveBeenCalled();
        expect(cb.onMove).not.toHaveBeenCalled();
        expect(el.setPointerCapture).not.toHaveBeenCalled();
        expect(latest?.controller.isDragging()).toBe(false);
        expect(latest?.following).toBe(true);

        // The controller is no longer pressed: wheel pans again.
        expect(fireEvent.wheel(el, { deltaX: 15 })).toBe(false);
        expect(cb.onMove).toHaveBeenLastCalledWith(NOW + MS_PER_HOUR);

        // A fresh press works normally.
        fireEvent.pointerDown(el, { pointerId: 2, clientX: 100, button: 0, buttons: 1 });
        fireEvent.pointerMove(el, { pointerId: 2, clientX: 130, buttons: 1 });
        expect(cb.onDragStart).toHaveBeenCalledTimes(1);
    });

    it('a pointerup on window ends a press and removes the window listeners', () => {
        const cb = makeCallbacks();
        const addSpy = jest.spyOn(window, 'addEventListener');
        const removeSpy = jest.spyOn(window, 'removeEventListener');
        render(<Harness resetKey="a" cb={cb} />);
        const el = viewport();

        fireEvent.pointerDown(el, { pointerId: 1, clientX: 100, button: 0, buttons: 1 });
        expect(addSpy).toHaveBeenCalledWith('pointerup', expect.any(Function));
        expect(addSpy).toHaveBeenCalledWith('pointercancel', expect.any(Function));

        fireEvent.pointerUp(window, { pointerId: 1, clientX: 900 });
        expect(removeSpy).toHaveBeenCalledWith('pointerup', expect.any(Function));
        expect(removeSpy).toHaveBeenCalledWith('pointercancel', expect.any(Function));

        // A move with a button held (another drag elsewhere) no longer reaches the controller.
        fireEvent.pointerMove(el, { pointerId: 1, clientX: 400, buttons: 1 });
        expect(cb.onDragStart).not.toHaveBeenCalled();
        expect(cb.onMove).not.toHaveBeenCalled();
        expect(fireEvent.wheel(el, { deltaX: 15 })).toBe(false);
        expect(cb.onMove).toHaveBeenCalledTimes(1);

        // A drag ended by a window pointercancel settles without gliding.
        fireEvent.pointerDown(el, { pointerId: 3, clientX: 100, button: 0, buttons: 1 });
        fireEvent.pointerMove(el, { pointerId: 3, clientX: 130, buttons: 1 });
        fireEvent.pointerCancel(window, { pointerId: 3 });
        expect(latest?.controller.isDragging()).toBe(false);
        expect(el.releasePointerCapture).toHaveBeenCalledWith(3);
        expect(cb.onGlideTarget).not.toHaveBeenCalled();
    });

    it('detaching mid-drag cancels the drag and stops listening to window', () => {
        jest.useFakeTimers();
        try {
            const cb = makeCallbacks();
            const { rerender } = render(<Harness resetKey="a" cb={cb} elKey="one" />);
            const el = viewport();
            fireEvent.pointerDown(el, { pointerId: 1, clientX: 100, button: 0, buttons: 1 });
            fireEvent.pointerMove(el, { pointerId: 1, clientX: 130, buttons: 1 });
            const controller = latest!.controller;
            expect(controller.isDragging()).toBe(true);

            const removeSpy = jest.spyOn(window, 'removeEventListener');
            rerender(<Harness resetKey="a" cb={cb} elKey="two" />);
            expect(latest?.controller).toBe(controller);
            expect(controller.isDragging()).toBe(false);
            expect(cb.onSettle).toHaveBeenCalledTimes(1);
            expect(el.releasePointerCapture).toHaveBeenCalledWith(1);
            expect(removeSpy).toHaveBeenCalledWith('pointerup', expect.any(Function));

            // The stale pointer's later release changes nothing.
            const center = controller.center;
            fireEvent.pointerUp(window, { pointerId: 1, clientX: 900 });
            act(() => {
                jest.advanceTimersByTime(1_000);
            });
            expect(controller.center).toBe(center);
            expect(cb.onGlideTarget).not.toHaveBeenCalled();
            expect(cb.onSettle).toHaveBeenCalledTimes(1);

            // The new element works.
            expect(fireEvent.wheel(viewport(), { deltaX: 15 })).toBe(false);
        } finally {
            jest.useRealTimers();
        }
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
                fireEvent.pointerMove(el, { buttons: 1, pointerId: 1, clientX: i * 20 });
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
