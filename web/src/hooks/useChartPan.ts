'use client';

import { RefObject, useEffect, useRef, useState } from 'react';
import { PanCallbacks, PanClock, PanController } from '@/utils/panController';

/** Pixels per line for line-mode wheel deltas (Firefox mouse wheels). */
const WHEEL_LINE_PX = 16;

/** Two fingers closer than this when the second lands do not start a pinch. */
export const MIN_PINCH_DIST_PX = 20;

/** WebKit's non-standard GestureEvent (Safari trackpad and iOS pinch). */
type GestureLike = Event & { scale: number; clientX: number };

const browserClock: PanClock = {
    wallNow: () => Date.now(),
    frameNow: () => performance.now(),
    requestFrame: (cb) => requestAnimationFrame(cb),
    cancelFrame: (id) => cancelAnimationFrame(id),
};

/** Wires native viewport events to the controller; returns a detach function. */
function attach(el: HTMLElement, controller: PanController): () => void {
    let active: number | null = null;
    let captured = false;
    /** Active touch pointers in client coordinates (at most two are tracked). */
    const touches = new Map<number, { x: number; y: number }>();
    /** An active pinch; `left` is the viewport's client left, read once at its start. */
    let pinch: { a: number; b: number; startDist: number; left: number } | null = null;
    /** The finger left down after a pinch: ignored until it lifts. */
    let lockedPointer: number | null = null;
    /** A WebKit gesture (desktop Safari trackpad pinch) is driving the zoom. */
    let gesturing = false;

    const relX = (clientX: number): number => clientX - el.getBoundingClientRect().left;
    const pinchGeometry = (): { dist: number; midX: number } | null => {
        if (!pinch) return null;
        const a = touches.get(pinch.a);
        const b = touches.get(pinch.b);
        if (!a || !b) return null;
        return { dist: Math.hypot(b.x - a.x, b.y - a.y), midX: (a.x + b.x) / 2 - pinch.left };
    };
    const releaseCapture = (pointerId: number): void => {
        try {
            if (el.hasPointerCapture(pointerId)) el.releasePointerCapture(pointerId);
        } catch {
            // The pointer may already be gone.
        }
    };
    /** Ends an active pinch and returns the other pinch pointer's id. */
    const endPinch = (liftedId: number): number | null => {
        if (!pinch) return null;
        const other = liftedId === pinch.a ? pinch.b : pinch.a;
        pinch = null;
        controller.zoomEnd();
        return other;
    };
    /** Forgets all touch state, ending a pinch if one is active. */
    const resetTouches = (): void => {
        if (pinch) {
            releaseCapture(pinch.a);
            releaseCapture(pinch.b);
            endPinch(pinch.a);
        }
        touches.clear();
        lockedPointer = null;
    };

    /**
     * Ends tracking of the active pointer: releases capture and removes the
     * window-level up/cancel listeners.
     */
    const release = (pointerId: number): void => {
        active = null;
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        if (!captured) return;
        captured = false;
        try {
            if (el.hasPointerCapture(pointerId)) el.releasePointerCapture(pointerId);
        } catch {
            // The pointer may already be gone.
        }
    };

    /**
     * Tracks touch pointers and starts a pinch when a second finger lands.
     * Returns true when the event must not reach the single-pointer path.
     */
    const touchDown = (e: PointerEvent): boolean => {
        // A primary touch begins a new contact set: any tracked touches are stale.
        if (e.isPrimary && touches.size > 0) resetTouches();
        if (touches.size === 0) {
            touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
            return false;
        }
        if (touches.size > 1 || pinch) return true; // A third touch is ignored.
        const [[firstId, first]] = touches;
        const dist = Math.hypot(e.clientX - first.x, e.clientY - first.y);
        if (dist < MIN_PINCH_DIST_PX) return true;
        // End single-pointer tracking without a pointerUp: no tap, no glide.
        if (active !== null) release(active);
        lockedPointer = null;
        // The pinch takes over from any WebKit gesture (iOS fires both).
        gesturing = false;
        touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const left = el.getBoundingClientRect().left;
        pinch = { a: firstId, b: e.pointerId, startDist: dist, left };
        controller.zoomStart((first.x + e.clientX) / 2 - left);
        for (const id of [firstId, e.pointerId]) {
            try {
                el.setPointerCapture(id);
            } catch {
                // Not supported or the pointer is no longer active.
            }
        }
        return true;
    };
    /** Returns true when the move belongs to a pinch or a locked finger. */
    const touchMove = (e: PointerEvent): boolean => {
        const point = touches.get(e.pointerId);
        if (!point) return false;
        point.x = e.clientX;
        point.y = e.clientY;
        if (e.pointerId === lockedPointer) return true;
        if (!pinch || (e.pointerId !== pinch.a && e.pointerId !== pinch.b)) return false;
        const g = pinchGeometry();
        if (g) controller.zoomUpdate(g.dist / pinch.startDist, g.midX);
        return true;
    };
    /** Returns true when the up/cancel belongs to a pinch or a locked finger. */
    const touchEnd = (e: PointerEvent): boolean => {
        if (!touches.delete(e.pointerId)) return false;
        if (pinch && (e.pointerId === pinch.a || e.pointerId === pinch.b)) {
            const other = endPinch(e.pointerId);
            lockedPointer = other !== null && touches.has(other) ? other : null;
            return true;
        }
        if (e.pointerId === lockedPointer) {
            lockedPointer = null;
            return true;
        }
        return false;
    };

    const onDown = (e: PointerEvent): void => {
        if (e.pointerType === 'touch' && touchDown(e)) return;
        if (active !== null || !e.isPrimary) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        active = e.pointerId;
        captured = false;
        // Capture starts only past the drag threshold, so a release outside the
        // viewport before then is seen only on window.
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onCancel);
        controller.pointerDown(e.clientX);
    };
    const onMove = (e: PointerEvent): void => {
        if (e.pointerType === 'touch' && touchMove(e)) return;
        if (e.pointerId !== active) return;
        if (e.pointerType === 'mouse' && e.buttons === 0) {
            // The button was released where we could not see it; this is a hover.
            release(e.pointerId);
            controller.pointerCancel();
            return;
        }
        if (controller.pointerMove(e.clientX) && !captured) {
            captured = true;
            try {
                el.setPointerCapture(e.pointerId);
            } catch {
                // Not supported or the pointer is no longer active.
            }
        }
    };
    // Registered on el and, while a pointer is active, on window. An event seen
    // by el bubbles to window, where `active` is already null, so it runs once.
    function onUp(e: PointerEvent): void {
        if (e.pointerType === 'touch' && touchEnd(e)) return;
        if (e.pointerId !== active) return;
        release(e.pointerId);
        controller.pointerUp(e.clientX);
    }
    function onCancel(e: PointerEvent): void {
        if (e.pointerType === 'touch' && touchEnd(e)) return;
        if (e.pointerId !== active) return;
        release(e.pointerId);
        controller.pointerCancel();
    }
    const onWheel = (e: WheelEvent): void => {
        const scale =
            e.deltaMode === 1 ? WHEEL_LINE_PX : e.deltaMode === 2 ? el.clientWidth || 800 : 1;
        const consumed = controller.wheel(
            e.deltaX * scale,
            e.deltaY * scale,
            { shift: e.shiftKey, ctrl: e.ctrlKey, meta: e.metaKey },
            relX(e.clientX),
        );
        if (consumed) e.preventDefault();
    };
    // WebKit gestures: always prevented (no page zoom). They drive the zoom only
    // with no touch pointers down (desktop Safari trackpad); on iOS the touch
    // pointers already drive the pinch.
    const onGestureStart = (e: Event): void => {
        e.preventDefault();
        if (touches.size > 0 || gesturing) return;
        gesturing = true;
        controller.zoomStart(relX((e as GestureLike).clientX));
    };
    const onGestureChange = (e: Event): void => {
        e.preventDefault();
        if (!gesturing || touches.size > 0) return;
        const g = e as GestureLike;
        controller.zoomUpdate(g.scale, relX(g.clientX));
    };
    const onGestureEnd = (e: Event): void => {
        e.preventDefault();
        const wasGesturing = gesturing;
        gesturing = false;
        // End the zoom whenever this gesture was driving it. A touch pinch that
        // took over cleared `gesturing`, so its zoom is left to the touch path.
        if (!wasGesturing) return;
        controller.zoomEnd();
    };
    // Two-finger touch moves over the chart must not pan or zoom the page.
    // Only touches inside the viewport count; a finger elsewhere does not.
    const onTouchMove = (e: TouchEvent): void => {
        const inside = Array.from(e.touches).filter((t) => el.contains(t.target as Node));
        if (inside.length >= 2) e.preventDefault();
    };
    const onKey = (e: KeyboardEvent): void => {
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        if (controller.key(e.key)) e.preventDefault();
    };

    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onCancel);
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('keydown', onKey);
    el.addEventListener('gesturestart', onGestureStart);
    el.addEventListener('gesturechange', onGestureChange);
    el.addEventListener('gestureend', onGestureEnd);
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => {
        if (active !== null) {
            // Nothing will deliver this pointer's up any more; end the press.
            release(active);
            controller.pointerCancel();
        }
        el.removeEventListener('pointerdown', onDown);
        el.removeEventListener('pointermove', onMove);
        el.removeEventListener('pointerup', onUp);
        el.removeEventListener('pointercancel', onCancel);
        el.removeEventListener('wheel', onWheel);
        el.removeEventListener('keydown', onKey);
        el.removeEventListener('gesturestart', onGestureStart);
        el.removeEventListener('gesturechange', onGestureChange);
        el.removeEventListener('gestureend', onGestureEnd);
        el.removeEventListener('touchmove', onTouchMove);
        resetTouches();
        if (gesturing) {
            gesturing = false;
            controller.zoomEnd();
        }
    };
}

/**
 * Owns a PanController for the chart viewport. The controller is centered on
 * now and recreated (the old one disposed) whenever `resetKey` changes.
 * Callbacks are read through a ref, so new closures never recreate it.
 */
export function useChartPan(
    viewportRef: RefObject<HTMLElement | null>,
    resetKey: string | null,
    cb: PanCallbacks,
): { controller: PanController; following: boolean } {
    const cbRef = useRef(cb);
    cbRef.current = cb;
    const [following, setFollowing] = useState(true);

    const holder = useRef<{ key: string | null; controller: PanController } | null>(null);
    if (holder.current === null || holder.current.key !== resetKey) {
        const callbacks: PanCallbacks = {
            onMove: (c) => cbRef.current.onMove(c),
            onSettle: (c) => cbRef.current.onSettle(c),
            onGlideTarget: (c) => cbRef.current.onGlideTarget(c),
            onDragStart: () => cbRef.current.onDragStart(),
            onZoomStart: () => cbRef.current.onZoomStart(),
            onFollowingChange: (f) => {
                setFollowing(f);
                cbRef.current.onFollowingChange(f);
            },
        };
        holder.current = {
            key: resetKey,
            controller: new PanController(Date.now(), callbacks, browserClock),
        };
    }
    const controller = holder.current.controller;

    useEffect(() => {
        setFollowing(controller.following);
        return () => controller.dispose();
    }, [controller]);

    // Re-attach whenever the viewport element or the controller changes. The
    // viewport may mount after the first render, so this runs after every render.
    const attached = useRef<{
        el: HTMLElement;
        controller: PanController;
        detach: () => void;
    } | null>(null);
    useEffect(() => {
        const el = viewportRef.current;
        const current = attached.current;
        if (current && current.el === el && current.controller === controller) return;
        current?.detach();
        attached.current = el ? { el, controller, detach: attach(el, controller) } : null;
    });
    useEffect(
        () => () => {
            attached.current?.detach();
            attached.current = null;
        },
        [],
    );

    return { controller, following };
}
