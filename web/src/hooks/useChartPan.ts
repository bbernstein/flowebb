'use client';

import { RefObject, useEffect, useRef, useState } from 'react';
import { PanCallbacks, PanClock, PanController } from '@/utils/panController';

/** Pixels per line for line-mode wheel deltas (Firefox mouse wheels). */
const WHEEL_LINE_PX = 16;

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

    const release = (pointerId: number): void => {
        active = null;
        if (!captured) return;
        captured = false;
        try {
            if (el.hasPointerCapture(pointerId)) el.releasePointerCapture(pointerId);
        } catch {
            // The pointer may already be gone.
        }
    };

    const onDown = (e: PointerEvent): void => {
        if (active !== null || !e.isPrimary) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        active = e.pointerId;
        captured = false;
        controller.pointerDown(e.clientX);
    };
    const onMove = (e: PointerEvent): void => {
        if (e.pointerId !== active) return;
        if (controller.pointerMove(e.clientX) && !captured) {
            captured = true;
            try {
                el.setPointerCapture(e.pointerId);
            } catch {
                // Not supported or the pointer is no longer active.
            }
        }
    };
    const onUp = (e: PointerEvent): void => {
        if (e.pointerId !== active) return;
        release(e.pointerId);
        controller.pointerUp(e.clientX);
    };
    const onCancel = (e: PointerEvent): void => {
        if (e.pointerId !== active) return;
        release(e.pointerId);
        controller.pointerCancel();
    };
    const onWheel = (e: WheelEvent): void => {
        const scale =
            e.deltaMode === 1 ? WHEEL_LINE_PX : e.deltaMode === 2 ? el.clientWidth || 800 : 1;
        const consumed = controller.wheel(e.deltaX * scale, e.deltaY * scale, {
            shift: e.shiftKey,
            ctrl: e.ctrlKey,
            meta: e.metaKey,
        });
        if (consumed) e.preventDefault();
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
    return () => {
        el.removeEventListener('pointerdown', onDown);
        el.removeEventListener('pointermove', onMove);
        el.removeEventListener('pointerup', onUp);
        el.removeEventListener('pointercancel', onCancel);
        el.removeEventListener('wheel', onWheel);
        el.removeEventListener('keydown', onKey);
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
