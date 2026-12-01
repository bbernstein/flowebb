import React, { useRef } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MS_PER_HOUR } from '@/utils/chartScale';
import { PanCallbacks, PanController } from '@/utils/panController';
import { MIN_PINCH_DIST_PX, useChartPan } from '@/hooks/useChartPan';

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

/** A viewport whose left edge is at client x 10 and which is 300px wide. */
const sizedViewport = (): HTMLElement => {
    const el = viewport();
    el.getBoundingClientRect = jest.fn(
        () =>
            ({
                left: 10,
                top: 0,
                right: 310,
                bottom: 100,
                width: 300,
                height: 100,
                x: 10,
                y: 0,
                toJSON: () => ({}),
            }) as DOMRect,
    );
    Object.defineProperty(el, 'clientWidth', { value: 300, configurable: true });
    return el;
};

const touchDown = (el: HTMLElement, pointerId: number, clientX: number, isPrimary: boolean) =>
    fireEvent.pointerDown(el, { pointerId, clientX, clientY: 50, isPrimary, pointerType: 'touch' });
const touchMove = (el: HTMLElement, pointerId: number, clientX: number, isPrimary: boolean) =>
    fireEvent.pointerMove(el, {
        pointerId,
        clientX,
        clientY: 50,
        isPrimary,
        buttons: 1,
        pointerType: 'touch',
    });
const touchUp = (el: HTMLElement, pointerId: number, clientX: number, isPrimary: boolean) =>
    fireEvent.pointerUp(el, { pointerId, clientX, clientY: 50, isPrimary, pointerType: 'touch' });

/** Dispatches a WebKit GestureEvent (not in jsdom) and returns it. */
const gesture = (el: HTMLElement, type: string, scale: number, clientX: number): Event => {
    const e = Object.assign(new Event(type, { cancelable: true }), { scale, clientX });
    act(() => {
        el.dispatchEvent(e);
    });
    return e;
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
    describe('zoom input', () => {
        const spies = (controller: PanController) => ({
            zoomStart: jest.spyOn(controller, 'zoomStart'),
            zoomUpdate: jest.spyOn(controller, 'zoomUpdate'),
            zoomEnd: jest.spyOn(controller, 'zoomEnd'),
            pointerMove: jest.spyOn(controller, 'pointerMove'),
            pointerUp: jest.spyOn(controller, 'pointerUp'),
        });

        it('exports the minimum pinch distance', () => {
            expect(MIN_PINCH_DIST_PX).toBe(20);
        });

        it('ctrl-wheel passes the viewport-relative cursor x as the anchor', () => {
            render(<Harness resetKey="a" cb={makeCallbacks()} />);
            const el = sizedViewport();
            const wheelSpy = jest.spyOn(latest!.controller, 'wheel');
            expect(fireEvent.wheel(el, { deltaY: 100, clientX: 70, ctrlKey: true })).toBe(false);
            expect(wheelSpy).toHaveBeenCalledWith(
                0,
                100,
                expect.objectContaining({ ctrl: true }),
                60,
            );
        });

        it('two touch pointers pinch: zoomStart at the midpoint, update by distance ratio, end on lift', () => {
            render(<Harness resetKey="a" cb={makeCallbacks()} />);
            const el = sizedViewport();
            const s = spies(latest!.controller);

            touchDown(el, 1, 110, true);
            touchDown(el, 2, 210, false);
            expect(s.zoomStart).toHaveBeenCalledWith(150);
            expect(latest!.controller.isZooming()).toBe(true);
            expect(el.setPointerCapture).toHaveBeenCalledWith(1);
            expect(el.setPointerCapture).toHaveBeenCalledWith(2);

            touchMove(el, 2, 310, false);
            expect(s.zoomUpdate).toHaveBeenLastCalledWith(2, 200);

            touchUp(el, 2, 310, false);
            expect(s.zoomEnd).toHaveBeenCalledTimes(1);
            expect(latest!.controller.isZooming()).toBe(false);

            // The remaining finger neither drags nor taps until it lifts.
            touchMove(el, 1, 40, true);
            touchUp(el, 1, 40, true);
            expect(s.pointerMove).not.toHaveBeenCalled();
            expect(s.pointerUp).not.toHaveBeenCalled();
            expect(s.zoomUpdate).toHaveBeenCalledTimes(1);
            expect(s.zoomEnd).toHaveBeenCalledTimes(1);

            // A later single touch drags normally.
            touchDown(el, 3, 100, true);
            touchMove(el, 3, 130, true);
            expect(latest!.controller.isDragging()).toBe(true);
        });

        it('a pointercancel on a pinch pointer ends the zoom', () => {
            render(<Harness resetKey="a" cb={makeCallbacks()} />);
            const el = sizedViewport();
            const s = spies(latest!.controller);
            touchDown(el, 1, 110, true);
            touchDown(el, 2, 210, false);
            fireEvent.pointerCancel(el, { pointerId: 1, pointerType: 'touch' });
            expect(s.zoomEnd).toHaveBeenCalledTimes(1);
            // The other finger is now locked.
            touchMove(el, 2, 400, false);
            expect(s.zoomUpdate).not.toHaveBeenCalled();
            expect(s.pointerMove).not.toHaveBeenCalled();
        });

        it('ignores a pinch that starts with fingers closer than MIN_PINCH_DIST_PX', () => {
            render(<Harness resetKey="a" cb={makeCallbacks()} />);
            const el = sizedViewport();
            const s = spies(latest!.controller);
            touchDown(el, 1, 110, true);
            touchDown(el, 2, 115, false);
            expect(s.zoomStart).not.toHaveBeenCalled();
            // The first finger still drags.
            touchMove(el, 1, 140, true);
            expect(latest!.controller.isDragging()).toBe(true);
        });

        it('a second finger cancels a one-finger drag without a glide', () => {
            const cb = makeCallbacks();
            render(<Harness resetKey="a" cb={cb} />);
            const el = sizedViewport();
            const controller = latest!.controller;
            const s = spies(controller);
            touchDown(el, 1, 100, true);
            touchMove(el, 1, 150, true);
            expect(controller.isDragging()).toBe(true);

            touchDown(el, 2, 250, false);
            expect(controller.isGliding()).toBe(false);
            expect(controller.isDragging()).toBe(false);
            expect(s.zoomStart).toHaveBeenCalledWith(190);
            expect(s.pointerUp).not.toHaveBeenCalled();
            expect(el.releasePointerCapture).toHaveBeenCalledWith(1);
            expect(cb.onGlideTarget).not.toHaveBeenCalled();
        });

        it('ignores a third touch', () => {
            render(<Harness resetKey="a" cb={makeCallbacks()} />);
            const el = sizedViewport();
            const s = spies(latest!.controller);
            touchDown(el, 1, 110, true);
            touchDown(el, 2, 210, false);
            touchDown(el, 3, 260, false);
            touchMove(el, 3, 300, false);
            touchUp(el, 3, 300, false);
            expect(s.zoomStart).toHaveBeenCalledTimes(1);
            expect(s.zoomUpdate).not.toHaveBeenCalled();
            expect(s.zoomEnd).not.toHaveBeenCalled();
            expect(latest!.controller.isZooming()).toBe(true);
        });

        it('one touch finger keeps the single-pointer path: drag, release, tap', () => {
            const cb = makeCallbacks();
            render(<Harness resetKey="a" cb={cb} />);
            const el = sizedViewport();
            const controller = latest!.controller;
            const s = spies(controller);
            touchDown(el, 1, 100, true);
            touchMove(el, 1, 130, true);
            expect(controller.isDragging()).toBe(true);
            expect(el.setPointerCapture).toHaveBeenCalledWith(1);
            touchUp(el, 1, 130, true);
            expect(s.pointerUp).toHaveBeenCalledWith(130);
            expect(controller.isDragging()).toBe(false);
            expect(el.releasePointerCapture).toHaveBeenCalledWith(1);

            // A tap: down and up with no movement past the threshold.
            s.pointerUp.mockClear();
            touchDown(el, 2, 200, true);
            touchUp(el, 2, 200, true);
            expect(s.pointerUp).toHaveBeenCalledWith(200);
            expect(s.zoomStart).not.toHaveBeenCalled();
        });

        it('mouse pointers keep the single-pointer path', () => {
            render(<Harness resetKey="a" cb={makeCallbacks()} />);
            const el = sizedViewport();
            const s = spies(latest!.controller);
            fireEvent.pointerDown(el, { pointerId: 1, clientX: 110, button: 0 });
            fireEvent.pointerDown(el, { pointerId: 2, clientX: 210, isPrimary: false });
            expect(s.zoomStart).not.toHaveBeenCalled();
        });

        it('prevents two-finger touchmove but not one-finger touchmove', () => {
            const addSpy = jest.spyOn(EventTarget.prototype, 'addEventListener');
            render(<Harness resetKey="a" cb={makeCallbacks()} />);
            const el = sizedViewport();
            const touchMoveAdds = addSpy.mock.calls.filter(
                (call, i) => call[0] === 'touchmove' && addSpy.mock.contexts[i] === el,
            );
            expect(touchMoveAdds).toEqual([['touchmove', expect.any(Function), { passive: false }]]);
            const child = document.createElement('span');
            el.appendChild(child);
            const outside = document.body;
            const touchMoveWith = (...targets: EventTarget[]): boolean => {
                const e = Object.assign(new Event('touchmove', { cancelable: true }), {
                    touches: targets.map((target) => ({ target })),
                });
                return el.dispatchEvent(e);
            };
            expect(touchMoveWith(el, child)).toBe(false);
            expect(touchMoveWith(el)).toBe(true);
            // Only touches inside the viewport count toward two fingers.
            expect(touchMoveWith(el, outside)).toBe(true);
        });

        it('Safari gesture events zoom when no touch pointers are down and are always prevented', () => {
            render(<Harness resetKey="a" cb={makeCallbacks()} />);
            const el = sizedViewport();
            const s = spies(latest!.controller);
            const events = [
                gesture(el, 'gesturestart', 1, 160),
                gesture(el, 'gesturechange', 0.5, 160),
                gesture(el, 'gestureend', 0.5, 160),
            ];
            expect(s.zoomStart).toHaveBeenCalledWith(150);
            expect(s.zoomUpdate).toHaveBeenCalledWith(0.5, 150);
            expect(s.zoomEnd).toHaveBeenCalled();
            for (const e of events) expect(e.defaultPrevented).toBe(true);
        });

        it('Safari gesture events do not drive zoom while a touch pinch is active', () => {
            render(<Harness resetKey="a" cb={makeCallbacks()} />);
            const el = sizedViewport();
            const s = spies(latest!.controller);
            touchDown(el, 1, 110, true);
            touchDown(el, 2, 210, false);
            const events = [
                gesture(el, 'gesturestart', 1, 160),
                gesture(el, 'gesturechange', 3, 160),
                gesture(el, 'gestureend', 3, 160),
            ];
            expect(s.zoomStart).toHaveBeenCalledTimes(1);
            expect(s.zoomUpdate).not.toHaveBeenCalled();
            expect(s.zoomEnd).not.toHaveBeenCalled();
            for (const e of events) expect(e.defaultPrevented).toBe(true);
        });

        it('a touch pinch takes over from a WebKit gesture that started first (iOS order)', () => {
            render(<Harness resetKey="a" cb={makeCallbacks()} />);
            const el = sizedViewport();
            const s = spies(latest!.controller);
            // With no touches known yet, gesturestart cannot tell it is iOS.
            const start = gesture(el, 'gesturestart', 1, 160);
            touchDown(el, 1, 110, true);
            touchDown(el, 2, 210, false);
            expect(s.zoomStart).toHaveBeenLastCalledWith(150); // the pinch's start
            s.zoomStart.mockClear();

            const change = gesture(el, 'gesturechange', 3, 160);
            touchMove(el, 2, 310, false);
            expect(s.zoomUpdate).toHaveBeenCalledTimes(1);
            expect(s.zoomUpdate).toHaveBeenCalledWith(2, 200); // the pinch's update only

            const end = gesture(el, 'gestureend', 3, 160);
            expect(s.zoomEnd).not.toHaveBeenCalled();
            expect(latest!.controller.isZooming()).toBe(true);
            for (const e of [start, change, end]) expect(e.defaultPrevented).toBe(true);

            touchUp(el, 2, 310, false);
            expect(s.zoomEnd).toHaveBeenCalledTimes(1);
            expect(s.zoomStart).not.toHaveBeenCalled();
            touchUp(el, 1, 110, true);

            // A later trackpad gesture (no touches) still zooms.
            gesture(el, 'gesturestart', 1, 160);
            gesture(el, 'gesturechange', 0.5, 160);
            gesture(el, 'gestureend', 0.5, 160);
            expect(s.zoomStart).toHaveBeenCalledWith(150);
            expect(s.zoomUpdate).toHaveBeenLastCalledWith(0.5, 150);
            expect(s.zoomEnd).toHaveBeenCalledTimes(2);
        });

        it('a gesture zoom ends on gestureend even with a stray non-primary touch down', () => {
            render(<Harness resetKey="a" cb={makeCallbacks()} />);
            const el = sizedViewport();
            const controller = latest!.controller;
            const s = spies(controller);
            gesture(el, 'gesturestart', 1, 160);
            expect(controller.isZooming()).toBe(true);
            // A lone non-primary touch neither starts a pinch nor becomes active.
            touchDown(el, 5, 110, false);
            gesture(el, 'gesturechange', 0.5, 160);
            gesture(el, 'gestureend', 0.5, 160);
            touchUp(el, 5, 110, false);
            expect(s.zoomEnd).toHaveBeenCalledTimes(1);
            expect(controller.isZooming()).toBe(false);
        });

        it('a new primary touch clears stale touch state, ending the pinch', () => {
            render(<Harness resetKey="a" cb={makeCallbacks()} />);
            const el = sizedViewport();
            const controller = latest!.controller;
            const s = spies(controller);
            const pointerDown = jest.spyOn(controller, 'pointerDown');
            touchDown(el, 1, 110, true);
            touchDown(el, 2, 210, false);
            expect(controller.isZooming()).toBe(true);

            // Touches 1 and 2 lifted unseen; touch 3 starts a new contact set.
            touchDown(el, 3, 100, true);
            expect(s.zoomEnd).toHaveBeenCalledTimes(1);
            expect(controller.isZooming()).toBe(false);
            expect(pointerDown).toHaveBeenLastCalledWith(100);
            touchMove(el, 3, 130, true);
            expect(controller.isDragging()).toBe(true);
            touchUp(el, 3, 130, true);
            expect(s.pointerUp).toHaveBeenCalledWith(130);
        });

        it('reads the viewport rect once per pinch, not on each pinch move', () => {
            render(<Harness resetKey="a" cb={makeCallbacks()} />);
            const el = sizedViewport();
            const s = spies(latest!.controller);
            touchDown(el, 1, 110, true);
            touchDown(el, 2, 210, false);
            const rect = el.getBoundingClientRect as jest.Mock;
            rect.mockClear();
            touchMove(el, 2, 310, false);
            touchMove(el, 1, 60, true);
            expect(rect).not.toHaveBeenCalled();
            expect(s.zoomUpdate).toHaveBeenLastCalledWith(2.5, 175);
        });

        it('passes onZoomStart through to the callbacks', () => {
            const first = makeCallbacks();
            const { rerender } = render(<Harness resetKey="a" cb={first} />);
            const second = makeCallbacks();
            rerender(<Harness resetKey="a" cb={second} />);
            const el = sizedViewport();
            touchDown(el, 1, 110, true);
            touchDown(el, 2, 210, false);
            expect(second.onZoomStart).toHaveBeenCalledTimes(1);
            expect(first.onZoomStart).not.toHaveBeenCalled();
        });

        it('detaching mid-pinch ends the zoom and removes the new listeners', () => {
            const cb = makeCallbacks();
            const { rerender } = render(<Harness resetKey="a" cb={cb} elKey="one" />);
            const el = sizedViewport();
            const controller = latest!.controller;
            const s = spies(controller);
            touchDown(el, 1, 110, true);
            touchDown(el, 2, 210, false);
            const removeSpy = jest.spyOn(el, 'removeEventListener');

            rerender(<Harness resetKey="a" cb={cb} elKey="two" />);
            expect(s.zoomEnd).toHaveBeenCalledTimes(1);
            expect(controller.isZooming()).toBe(false);
            for (const type of ['touchmove', 'gesturestart', 'gesturechange', 'gestureend']) {
                expect(removeSpy).toHaveBeenCalledWith(type, expect.any(Function));
            }

            // Stale events on the old element change nothing.
            touchMove(el, 2, 400, false);
            gesture(el, 'gesturestart', 1, 160);
            expect(s.zoomUpdate).not.toHaveBeenCalled();
            expect(s.zoomStart).toHaveBeenCalledTimes(1);
        });

        it('detaching mid-gesture ends the zoom', () => {
            const cb = makeCallbacks();
            const { rerender } = render(<Harness resetKey="a" cb={cb} elKey="one" />);
            const el = sizedViewport();
            const controller = latest!.controller;
            gesture(el, 'gesturestart', 1, 160);
            expect(controller.isZooming()).toBe(true);
            rerender(<Harness resetKey="a" cb={cb} elKey="two" />);
            expect(controller.isZooming()).toBe(false);
        });
    });
});
