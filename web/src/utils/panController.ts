import { clampCenter, MS_PER_DAY, MS_PER_HOUR, pxToMs } from '@/utils/chartScale';
import {
    centerForAnchor,
    clampScale,
    MAX_PX_PER_HOUR,
    timeAtX,
    wheelZoomFactor,
    zoomAround,
} from '@/utils/chartZoom';
import {
    estimateVelocity,
    predictStopDistance,
    PriorGlide,
    releaseVelocity,
    Sample,
    stepGlide,
} from '@/utils/momentum';

export const DRAG_THRESHOLD_PX = 5;
export const KEY_PAN_MS = 3 * MS_PER_HOUR;
export const KEY_ANIM_MS = 250;
export const RECENTER_ANIM_MS = 400;
export const RECENTER_JUMP_THRESHOLD_MS = MS_PER_DAY;
export const RECENTER_JUMP_TO_MS = 6 * MS_PER_HOUR;
export const WHEEL_SETTLE_MS = 150;
/** Scale factor per +/- key press. */
export const KEY_ZOOM_FACTOR = 1.5;

/** Time sources. Wall time is for "now" and clamping; frame time is for samples and steps. */
export interface PanClock {
    wallNow(): number;
    frameNow(): number;
    requestFrame(cb: (t: number) => void): number;
    cancelFrame(id: number): void;
}

export interface PanCallbacks {
    /** Every frame or move. Must be cheap and synchronous. */
    onMove(center: number): void;
    /** Movement fully stopped. */
    onSettle(center: number): void;
    /** A glide started or was boosted; `stopCenter` is where it is predicted to stop. */
    onGlideTarget(stopCenter: number): void;
    onDragStart(): void;
    onFollowingChange(following: boolean): void;
    /** A zoom gesture began (pinch, Safari gesture, or the first event of a ctrl/meta-wheel burst). Its end is reported by onSettle. */
    onZoomStart(): void;
}

export interface WheelMods {
    shift: boolean;
    ctrl: boolean;
    meta: boolean;
}

type Mode = 'idle' | 'pressed' | 'dragging' | 'gliding' | 'animating' | 'zooming';

const easeOutCubic = (p: number): number => 1 - (1 - p) ** 3;

/**
 * DOM-free movement model for the tide chart: drag, momentum glide with
 * accelerating flicks, horizontal wheel, arrow and Home keys, recenter on now, jump to a date,
 * following now, and zoom (pinch, ctrl/meta wheel, +/- keys). A finger moving
 * right moves the center back in time. Pixel distances convert to time at the
 * live scale (px/hour).
 */
export class PanController {
    private _center: number;
    private _following = true;
    private mode: Mode = 'idle';
    private frameId: number | null = null;
    private settleTimer: ReturnType<typeof setTimeout> | null = null;

    // Zoom state. Width 0 (unset) pins the scale at the maximum.
    private _scale = MAX_PX_PER_HOUR;
    private viewportWidth = 0;
    private zoomStartScale = MAX_PX_PER_HOUR;
    private zoomAnchorTime = 0;
    /** The current 'zooming' mode is a ctrl/meta-wheel burst (not a pinch). */
    private wheelZooming = false;

    // Pointer state.
    private downX = 0;
    private downCenter = 0;
    private samples: Sample[] = [];
    private prior: PriorGlide | null = null;
    /** The press stopped a glide, animation, or pending wheel settle, so its end must settle. */
    private interrupted = false;

    // Glide state.
    private velocity = 0;
    private lastStepAt = 0;

    // Animation state.
    private animFrom = 0;
    private animTo = 0;
    private animStart = 0;
    private animDuration = 0;
    private animIsKey = false;

    constructor(
        initialCenter: number,
        private readonly cb: PanCallbacks,
        private readonly clock: PanClock,
    ) {
        this._center = initialCenter;
    }

    get center(): number {
        return this._center;
    }

    get following(): boolean {
        return this._following;
    }

    /** Live scale in px/hour. */
    get scale(): number {
        return this._scale;
    }

    /** True during a pinch, Safari gesture, or ctrl/meta-wheel zoom burst. */
    isZooming(): boolean {
        return this.mode === 'zooming';
    }

    /** Stores the viewport width and re-clamps the scale; settles if it changed while idle. */
    setViewportWidth(width: number): void {
        this.viewportWidth = width;
        const next = clampScale(this._scale, width);
        if (next === this._scale) return;
        this._scale = next;
        if (this.mode === 'idle' && this.settleTimer === null) this.cb.onSettle(this._center);
    }

    /** Begins a pinch or gesture zoom anchored at viewport x. Cancels motion without momentum. */
    zoomStart(anchorX: number): void {
        this.stopMotion();
        this.resetPointer();
        this.zoomStartScale = this._scale;
        this.zoomAnchorTime = timeAtX(this._center, anchorX, this.viewportWidth, this._scale);
        this.mode = 'zooming';
        this.cb.onZoomStart();
    }

    /** Scales by `factor` relative to the gesture start, keeping the anchored time under anchorX. */
    zoomUpdate(factor: number, anchorX: number): void {
        if (this.mode !== 'zooming' || this.wheelZooming) return;
        this._scale = clampScale(this.zoomStartScale * factor, this.viewportWidth);
        const before = this._center;
        this.setCenter(
            centerForAnchor(this.zoomAnchorTime, anchorX, this.viewportWidth, this._scale),
        );
        this.endFollowingUnlessCentered(anchorX, before);
    }

    zoomEnd(): void {
        if (this.mode !== 'zooming' || this.wheelZooming) return;
        this.mode = 'idle';
        this.cb.onSettle(this._center);
    }

    /** True from the drag-threshold crossing until pointer up or cancel. */
    isDragging(): boolean {
        return this.mode === 'dragging';
    }

    /** True while a momentum glide is running. */
    isGliding(): boolean {
        return this.mode === 'gliding';
    }

    pointerDown(x: number): void {
        const now = this.clock.frameNow();
        const wasMoving = this.mode !== 'idle' || this.settleTimer !== null;
        this.prior = this.mode === 'gliding' ? { velocity: this.velocity, endedAt: now } : null;
        this.stopMotion();
        this.interrupted = wasMoving;
        this.mode = 'pressed';
        this.downX = x;
        this.downCenter = this._center;
        this.samples = [{ t: now, x }];
    }

    /** Returns true once the pointer is past the drag threshold. */
    pointerMove(x: number): boolean {
        if (this.mode !== 'pressed' && this.mode !== 'dragging') return false;
        this.samples.push({ t: this.clock.frameNow(), x });
        if (this.mode === 'pressed') {
            if (Math.abs(x - this.downX) <= DRAG_THRESHOLD_PX) return false;
            this.mode = 'dragging';
            this.cb.onDragStart();
            this.setFollowing(false);
        }
        this.setCenter(this.downCenter - pxToMs(x - this.downX, this._scale));
        return true;
    }

    pointerUp(x: number): void {
        if (this.mode === 'pressed') {
            this.endPress();
            return;
        }
        if (this.mode !== 'dragging') return;
        this.pointerMove(x);
        const now = this.clock.frameNow();
        const v = releaseVelocity(estimateVelocity(this.samples), this.prior, now);
        this.samples = [];
        this.prior = null;
        if (v === 0) {
            this.mode = 'idle';
            this.cb.onSettle(this._center);
            return;
        }
        this.cb.onGlideTarget(
            this.clamp(this._center - pxToMs(predictStopDistance(v), this._scale)),
        );
        this.mode = 'gliding';
        this.velocity = v;
        this.lastStepAt = now;
        this.frameId = this.clock.requestFrame(this.glideStep);
    }

    pointerCancel(): void {
        if (this.mode === 'pressed') {
            this.endPress();
        } else if (this.mode === 'dragging') {
            this.mode = 'idle';
            this.samples = [];
            this.prior = null;
            this.cb.onSettle(this._center);
        }
    }

    /**
     * Returns true when consumed, so the caller should call preventDefault.
     * Ctrl/meta wheel zooms around anchorX (default: the viewport center).
     */
    wheel(deltaX: number, deltaY: number, mods: WheelMods, anchorX?: number): boolean {
        if (mods.ctrl || mods.meta) {
            this.wheelZoom(deltaY, anchorX ?? this.viewportWidth / 2);
            return true;
        }
        let delta: number;
        if (mods.shift) {
            delta = deltaY !== 0 ? deltaY : deltaX;
        } else {
            if (Math.abs(deltaX) <= Math.abs(deltaY)) return false;
            delta = deltaX;
        }
        if (delta === 0) return false;
        if (this.mode === 'pressed' || this.mode === 'dragging') return true;
        this.stopMotion();
        this.setFollowing(false);
        this.setCenter(this._center + pxToMs(delta, this._scale));
        this.settleTimer = setTimeout(() => {
            this.settleTimer = null;
            this.cb.onSettle(this._center);
        }, WHEEL_SETTLE_MS);
        return true;
    }

    /** Returns true when handled. */
    key(key: string): boolean {
        if (key === 'Home') {
            this.recenter();
            return true;
        }
        const zoomIn = key === '+' || key === '=';
        const zoomOut = key === '-' || key === '_';
        if (zoomIn || zoomOut) {
            if (this.mode !== 'pressed' && this.mode !== 'dragging') {
                this.keyZoom(zoomIn ? KEY_ZOOM_FACTOR : 1 / KEY_ZOOM_FACTOR);
            }
            return true;
        }
        if (key !== 'ArrowLeft' && key !== 'ArrowRight') return false;
        if (this.mode === 'pressed' || this.mode === 'dragging') return true;
        const base = this.mode === 'animating' && this.animIsKey ? this.animTo : this._center;
        const step = KEY_PAN_MS * this.zoomOutRatio();
        const target = base + (key === 'ArrowRight' ? step : -step);
        this.setFollowing(false);
        this.animate(target, KEY_ANIM_MS, true);
        return true;
    }

    /** Animates back to now (jumping close first when far away) and resumes following. */
    recenter(): void {
        this.moveTo(this.clock.wallNow(), true);
    }

    /**
     * Animates to a time (clamped to the pan limit), jumping close first when
     * far away, and stops following now.
     */
    jumpTo(time: number): void {
        this.moveTo(this.clamp(time), false);
    }

    /** Shared by recenter and jumpTo: stop motion, jump close when far, animate to target. */
    private moveTo(target: number, follow: boolean): void {
        this.stopMotion();
        this.resetPointer();
        const offset = this._center - target;
        const ratio = this.zoomOutRatio();
        if (Math.abs(offset) > RECENTER_JUMP_THRESHOLD_MS * ratio) {
            this.setCenter(target + Math.sign(offset) * RECENTER_JUMP_TO_MS * ratio);
        }
        this.setFollowing(follow);
        this.animate(target, RECENTER_ANIM_MS, false);
    }

    /** Keeps the center on `now` while following and idle. */
    followTo(now: number): void {
        if (!this._following || this.mode !== 'idle' || this.settleTimer !== null) return;
        this.setCenter(now);
        this.cb.onSettle(this._center);
    }

    /** Cancels any pending frame or timer. The controller stays usable. */
    dispose(): void {
        this.stopMotion();
        this.resetPointer();
    }

    private readonly glideStep = (): void => {
        this.frameId = null;
        if (this.mode !== 'gliding') return;
        const now = this.clock.frameNow();
        const dt = now - this.lastStepAt;
        this.lastStepAt = now;
        let done = false;
        if (dt > 0) {
            const step = stepGlide(this.velocity, dt);
            this.velocity = step.velocity;
            const wanted = this._center - pxToMs(step.dx, this._scale);
            const hitBound = this.setCenter(wanted) !== wanted;
            done = step.done || hitBound;
        }
        if (done) {
            this.mode = 'idle';
            this.velocity = 0;
            this.cb.onSettle(this._center);
        } else {
            this.frameId = this.clock.requestFrame(this.glideStep);
        }
    };

    private readonly animStep = (): void => {
        this.frameId = null;
        if (this.mode !== 'animating') return;
        const p = Math.min(1, (this.clock.frameNow() - this.animStart) / this.animDuration);
        const next =
            p >= 1 ? this.animTo : this.animFrom + (this.animTo - this.animFrom) * easeOutCubic(p);
        this.setCenter(next);
        if (p >= 1) {
            this.mode = 'idle';
            this.cb.onSettle(this._center);
        } else {
            this.frameId = this.clock.requestFrame(this.animStep);
        }
    };

    private animate(target: number, durationMs: number, isKey: boolean): void {
        this.stopMotion();
        this.mode = 'animating';
        this.animFrom = this._center;
        this.animTo = this.clamp(target);
        this.animStart = this.clock.frameNow();
        this.animDuration = durationMs;
        this.animIsKey = isKey;
        this.frameId = this.clock.requestFrame(this.animStep);
    }

    /** One ctrl/meta-wheel event: starts a burst if needed, zooms, and restarts the settle timer. */
    private wheelZoom(deltaY: number, anchorX: number): void {
        if (this.mode === 'pressed' || this.mode === 'dragging') return;
        if (deltaY === 0) return;
        if (!this.wheelZooming) {
            this.stopMotion();
            this.mode = 'zooming';
            this.wheelZooming = true;
            this.cb.onZoomStart();
        }
        const before = this._center;
        this.applyScale(this._scale * wheelZoomFactor(deltaY), anchorX);
        this.endFollowingUnlessCentered(anchorX, before);
        if (this.settleTimer !== null) clearTimeout(this.settleTimer);
        this.settleTimer = setTimeout(() => {
            this.settleTimer = null;
            this.mode = 'idle';
            this.wheelZooming = false;
            this.cb.onSettle(this._center);
        }, WHEEL_SETTLE_MS);
    }

    /**
     * A +/- key: zooms around the viewport center at once and settles. Following
     * is kept. A recenter in progress is finished first, so it lands on now.
     */
    private keyZoom(factor: number): void {
        if (this.mode === 'animating' && !this.animIsKey) this.setCenter(this.animTo);
        this.stopMotion();
        this.applyScale(this._scale * factor, this.viewportWidth / 2);
        this.cb.onSettle(this._center);
    }

    /** Clamps and stores a new scale, keeping the time under anchorX fixed. */
    private applyScale(wanted: number, anchorX: number): void {
        const old = this._scale;
        this._scale = clampScale(wanted, this.viewportWidth);
        this.setCenter(zoomAround(this._center, anchorX, this.viewportWidth, old, this._scale));
    }

    /** A zoom anchored off-center, or one that moved the center, ends following. */
    private endFollowingUnlessCentered(anchorX: number, centerBefore: number): void {
        if (Math.abs(anchorX - this.viewportWidth / 2) > 0.5 || this._center !== centerBefore) {
            this.setFollowing(false);
        }
    }

    /** How many times more time a pixel covers than at the default scale. */
    private zoomOutRatio(): number {
        return MAX_PX_PER_HOUR / this._scale;
    }

    /** A press that never became a drag. Settles only if it interrupted movement. */
    private endPress(): void {
        const interrupted = this.interrupted;
        this.resetPointer();
        if (interrupted) this.cb.onSettle(this._center);
    }

    /** Stops a glide, animation, zoom, or pending wheel settle without settling. */
    private stopMotion(): void {
        if (this.frameId !== null) {
            this.clock.cancelFrame(this.frameId);
            this.frameId = null;
        }
        if (this.settleTimer !== null) {
            clearTimeout(this.settleTimer);
            this.settleTimer = null;
        }
        if (this.mode === 'gliding' || this.mode === 'animating' || this.mode === 'zooming') {
            this.mode = 'idle';
        }
        this.wheelZooming = false;
        this.velocity = 0;
    }

    private resetPointer(): void {
        if (this.mode === 'pressed' || this.mode === 'dragging') this.mode = 'idle';
        this.samples = [];
        this.prior = null;
        this.interrupted = false;
    }

    private clamp(center: number): number {
        return clampCenter(center, this.clock.wallNow());
    }

    /** Clamps, stores, and reports a new center; returns the stored value. */
    private setCenter(center: number): number {
        this._center = this.clamp(center);
        this.cb.onMove(this._center);
        return this._center;
    }

    private setFollowing(following: boolean): void {
        if (this._following === following) return;
        this._following = following;
        this.cb.onFollowingChange(following);
    }
}
