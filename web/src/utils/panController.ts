import { clampCenter, MS_PER_DAY, MS_PER_HOUR, pxToMs } from '@/utils/chartScale';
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
}

export interface WheelMods {
    shift: boolean;
    ctrl: boolean;
    meta: boolean;
}

type Mode = 'idle' | 'pressed' | 'dragging' | 'gliding' | 'animating';

const easeOutCubic = (p: number): number => 1 - (1 - p) ** 3;

/**
 * DOM-free movement model for the tide chart: drag, momentum glide with
 * accelerating flicks, horizontal wheel, arrow and Home keys, recenter on now,
 * and following now. A finger moving right moves the center back in time.
 */
export class PanController {
    private _center: number;
    private _following = true;
    private mode: Mode = 'idle';
    private frameId: number | null = null;
    private settleTimer: ReturnType<typeof setTimeout> | null = null;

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
        this.setCenter(this.downCenter - pxToMs(x - this.downX));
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
        this.cb.onGlideTarget(this.clamp(this._center - pxToMs(predictStopDistance(v))));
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

    /** Returns true when consumed, so the caller should call preventDefault. */
    wheel(deltaX: number, deltaY: number, mods: WheelMods): boolean {
        if (mods.ctrl || mods.meta) return false;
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
        this.setCenter(this._center + pxToMs(delta));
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
        if (key !== 'ArrowLeft' && key !== 'ArrowRight') return false;
        if (this.mode === 'pressed' || this.mode === 'dragging') return true;
        const base = this.mode === 'animating' && this.animIsKey ? this.animTo : this._center;
        const target = base + (key === 'ArrowRight' ? KEY_PAN_MS : -KEY_PAN_MS);
        this.setFollowing(false);
        this.animate(target, KEY_ANIM_MS, true);
        return true;
    }

    /** Animates back to now (jumping close first when far away) and resumes following. */
    recenter(): void {
        const now = this.clock.wallNow();
        this.stopMotion();
        this.resetPointer();
        const offset = this._center - now;
        if (Math.abs(offset) > RECENTER_JUMP_THRESHOLD_MS) {
            this.setCenter(now + Math.sign(offset) * RECENTER_JUMP_TO_MS);
        }
        this.setFollowing(true);
        this.animate(now, RECENTER_ANIM_MS, false);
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
            const wanted = this._center - pxToMs(step.dx);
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

    /** A press that never became a drag. Settles only if it interrupted movement. */
    private endPress(): void {
        const interrupted = this.interrupted;
        this.resetPointer();
        if (interrupted) this.cb.onSettle(this._center);
    }

    /** Stops a glide, animation, or pending wheel settle without settling. */
    private stopMotion(): void {
        if (this.frameId !== null) {
            this.clock.cancelFrame(this.frameId);
            this.frameId = null;
        }
        if (this.settleTimer !== null) {
            clearTimeout(this.settleTimer);
            this.settleTimer = null;
        }
        if (this.mode === 'gliding' || this.mode === 'animating') this.mode = 'idle';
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
