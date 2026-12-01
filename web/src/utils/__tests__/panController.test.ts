import { MS_PER_DAY, MS_PER_HOUR, PAN_LIMIT_MS, pxToMs } from '@/utils/chartScale';
import { predictStopDistance } from '@/utils/momentum';
import {
    DRAG_THRESHOLD_PX,
    KEY_ANIM_MS,
    KEY_PAN_MS,
    PanCallbacks,
    PanClock,
    PanController,
    RECENTER_ANIM_MS,
    RECENTER_JUMP_THRESHOLD_MS,
    RECENTER_JUMP_TO_MS,
} from '@/utils/panController';

const NOW = Date.UTC(2026, 10, 30, 12, 0, 0);

/** Wall time stays at `wall` unless a test changes it; frame time advances explicitly. */
class FakeClock implements PanClock {
    wall = NOW;
    frame = 1_000;
    private nextId = 1;
    private readonly queue = new Map<number, (t: number) => void>();

    wallNow = (): number => this.wall;
    frameNow = (): number => this.frame;
    requestFrame = (cb: (t: number) => void): number => {
        const id = this.nextId++;
        this.queue.set(id, cb);
        return id;
    };
    cancelFrame = (id: number): void => {
        this.queue.delete(id);
    };

    get pending(): number {
        return this.queue.size;
    }

    advance(ms: number): void {
        this.frame += ms;
    }

    flushFrames(ms: number, stepMs = 16): void {
        for (let elapsed = 0; elapsed < ms; elapsed += stepMs) {
            this.frame += stepMs;
            const cbs = [...this.queue.values()];
            this.queue.clear();
            cbs.forEach((cb) => cb(this.frame));
        }
    }
}

const makeCallbacks = () => ({
    onMove: jest.fn<void, [number]>(),
    onSettle: jest.fn<void, [number]>(),
    onGlideTarget: jest.fn<void, [number]>(),
    onDragStart: jest.fn<void, []>(),
    onFollowingChange: jest.fn<void, [boolean]>(),
});

type Callbacks = ReturnType<typeof makeCallbacks> & PanCallbacks;

const setup = (initialCenter = NOW) => {
    const clock = new FakeClock();
    const cb: Callbacks = makeCallbacks();
    const c = new PanController(initialCenter, cb, clock);
    return { clock, cb, c };
};

/** A rightward flick: 200 px over 100 ms (2 px/ms), then release. */
const flick = (c: PanController, clock: FakeClock, x0 = 0): void => {
    c.pointerDown(x0);
    for (let i = 1; i <= 10; i++) {
        clock.advance(10);
        c.pointerMove(x0 + i * 20);
    }
    c.pointerUp(x0 + 200);
};

const noMods = { shift: false, ctrl: false, meta: false };

describe('PanController', () => {
    it('exports the specified constants', () => {
        expect(DRAG_THRESHOLD_PX).toBe(5);
        expect(KEY_PAN_MS).toBe(3 * MS_PER_HOUR);
        expect(KEY_ANIM_MS).toBe(250);
        expect(RECENTER_ANIM_MS).toBe(400);
        expect(RECENTER_JUMP_THRESHOLD_MS).toBe(MS_PER_DAY);
        expect(RECENTER_JUMP_TO_MS).toBe(6 * MS_PER_HOUR);
    });

    it('starts at the initial center, following', () => {
        const { c } = setup(NOW - 5);
        expect(c.center).toBe(NOW - 5);
        expect(c.following).toBe(true);
        expect(c.isDragging()).toBe(false);
        expect(c.isGliding()).toBe(false);
    });

    it('drag right moves center back in time by 1 h per 15 px', () => {
        const { c, cb } = setup();
        c.pointerDown(100);
        expect(c.pointerMove(104)).toBe(false);
        expect(cb.onMove).not.toHaveBeenCalled();
        expect(c.isDragging()).toBe(false);
        expect(c.pointerMove(130)).toBe(true);
        expect(cb.onDragStart).toHaveBeenCalledTimes(1);
        expect(c.center).toBe(NOW - 2 * MS_PER_HOUR);
        expect(cb.onMove).toHaveBeenLastCalledWith(NOW - 2 * MS_PER_HOUR);
        expect(c.following).toBe(false);
        expect(cb.onFollowingChange).toHaveBeenCalledWith(false);
        expect(c.isDragging()).toBe(true);

        expect(c.pointerMove(85)).toBe(true);
        expect(c.center).toBe(NOW + MS_PER_HOUR);
        expect(cb.onDragStart).toHaveBeenCalledTimes(1);
        expect(cb.onFollowingChange).toHaveBeenCalledTimes(1);
    });

    it('ignores moves without a pointer down', () => {
        const { c, cb } = setup();
        expect(c.pointerMove(300)).toBe(false);
        c.pointerUp(300);
        c.pointerCancel();
        expect(cb.onMove).not.toHaveBeenCalled();
        expect(cb.onSettle).not.toHaveBeenCalled();
    });

    it('slow release settles without gliding', () => {
        const { c, cb, clock } = setup();
        c.pointerDown(100);
        for (let i = 1; i <= 6; i++) {
            clock.advance(100);
            c.pointerMove(100 + i * 10); // 0.1 px/ms
        }
        c.pointerUp(160);
        expect(c.isDragging()).toBe(false);
        expect(cb.onGlideTarget).not.toHaveBeenCalled();
        expect(cb.onSettle).toHaveBeenCalledTimes(1);
        expect(cb.onSettle).toHaveBeenCalledWith(NOW - 4 * MS_PER_HOUR);
        expect(clock.pending).toBe(0);
    });

    it('a drag that stops before release does not glide', () => {
        const { c, cb, clock } = setup();
        flickWithoutRelease(c, clock);
        clock.advance(500);
        c.pointerUp(200);
        expect(cb.onGlideTarget).not.toHaveBeenCalled();
        expect(cb.onSettle).toHaveBeenCalledTimes(1);
    });

    it('fast release glides, reports the predicted stop, and settles where predicted', () => {
        const { c, cb, clock } = setup();
        flick(c, clock);
        const released = c.center;
        expect(released).toBe(NOW - pxToMs(200));
        expect(c.isDragging()).toBe(false);
        expect(c.isGliding()).toBe(true);
        expect(cb.onGlideTarget).toHaveBeenCalledTimes(1);
        const target = cb.onGlideTarget.mock.calls[0][0];
        expect(target).toBeCloseTo(released - pxToMs(predictStopDistance(2)));
        expect(cb.onSettle).not.toHaveBeenCalled();

        const movesBefore = cb.onMove.mock.calls.length;
        clock.flushFrames(5_000);
        expect(cb.onMove.mock.calls.length).toBeGreaterThan(movesBefore + 10);
        expect(cb.onSettle).toHaveBeenCalledTimes(1);
        expect(cb.onSettle).toHaveBeenCalledWith(c.center);
        expect(c.isGliding()).toBe(false);
        expect(clock.pending).toBe(0);

        const predicted = released - target;
        const actual = released - c.center;
        expect(actual).toBeGreaterThan(0);
        expect(Math.abs(actual - predicted) / predicted).toBeLessThanOrEqual(0.02);
    });

    it('second same-direction flick during a glide travels farther than the first', () => {
        const single = setup();
        flick(single.c, single.clock);
        const firstRelease = single.c.center;
        single.clock.flushFrames(5_000);
        const firstDistance = firstRelease - single.c.center;

        const chained = setup();
        flick(chained.c, chained.clock);
        chained.clock.flushFrames(100);
        flick(chained.c, chained.clock, 50);
        const secondRelease = chained.c.center;
        chained.clock.flushFrames(10_000);
        const secondDistance = secondRelease - chained.c.center;

        expect(firstDistance).toBeGreaterThan(0);
        expect(secondDistance).toBeGreaterThan(firstDistance * 1.5);
        expect(chained.cb.onGlideTarget).toHaveBeenCalledTimes(2);
        expect(chained.cb.onSettle).toHaveBeenCalledTimes(1);
    });

    it('pointerDown stops a glide; the following tap settles', () => {
        const { c, cb, clock } = setup();
        flick(c, clock);
        clock.flushFrames(100);
        const stoppedAt = c.center;
        const moves = cb.onMove.mock.calls.length;

        c.pointerDown(500);
        expect(c.isGliding()).toBe(false);
        clock.flushFrames(500);
        expect(cb.onMove.mock.calls.length).toBe(moves);
        expect(c.center).toBe(stoppedAt);
        expect(cb.onSettle).not.toHaveBeenCalled();

        c.pointerUp(500);
        expect(cb.onSettle).toHaveBeenCalledTimes(1);
        expect(cb.onSettle).toHaveBeenCalledWith(stoppedAt);
        expect(cb.onDragStart).toHaveBeenCalledTimes(1); // only the flick's drag
    });

    it('glide stops at the pan bound', () => {
        const bound = NOW - PAN_LIMIT_MS;
        const { c, cb, clock } = setup(bound + 20 * MS_PER_HOUR);
        flick(c, clock);
        expect(cb.onGlideTarget).toHaveBeenCalledWith(bound);
        clock.flushFrames(200);
        expect(c.center).toBe(bound);
        expect(cb.onSettle).toHaveBeenCalledTimes(1);
        expect(cb.onSettle).toHaveBeenCalledWith(bound);
        expect(clock.pending).toBe(0);
    });

    it('drag is clamped to the pan bound', () => {
        const bound = NOW + PAN_LIMIT_MS;
        const { c } = setup(bound - MS_PER_HOUR);
        c.pointerDown(500);
        c.pointerMove(400); // 100 px left = +6.67 h
        expect(c.center).toBe(bound);
    });

    it('pointerCancel ends a drag and settles; cancelling a plain press does nothing', () => {
        const { c, cb } = setup();
        c.pointerDown(0);
        c.pointerMove(30);
        c.pointerCancel();
        expect(c.isDragging()).toBe(false);
        expect(cb.onSettle).toHaveBeenCalledTimes(1);
        expect(cb.onSettle).toHaveBeenCalledWith(NOW + 0 - pxToMs(30));

        c.pointerDown(0);
        c.pointerCancel();
        expect(cb.onSettle).toHaveBeenCalledTimes(1);
    });

    it('horizontal wheel pans forward and is consumed; vertical wheel and ctrl-wheel are not; shift+vertical pans', () => {
        const { c, cb } = setup();
        expect(c.wheel(30, 0, noMods)).toBe(true);
        expect(c.center).toBe(NOW + 2 * MS_PER_HOUR);
        expect(cb.onMove).toHaveBeenLastCalledWith(NOW + 2 * MS_PER_HOUR);
        expect(c.following).toBe(false);

        expect(c.wheel(0, 30, noMods)).toBe(false);
        expect(c.wheel(2, 30, noMods)).toBe(false); // mostly vertical
        expect(c.wheel(30, 0, { ...noMods, ctrl: true })).toBe(false);
        expect(c.wheel(30, 0, { ...noMods, meta: true })).toBe(false);
        expect(c.wheel(0, 0, noMods)).toBe(false);
        expect(c.center).toBe(NOW + 2 * MS_PER_HOUR);

        expect(c.wheel(0, -15, { ...noMods, shift: true })).toBe(true);
        expect(c.center).toBe(NOW + MS_PER_HOUR);
        // Some browsers already map shift+wheel to deltaX.
        expect(c.wheel(-15, 0, { ...noMods, shift: true })).toBe(true);
        expect(c.center).toBe(NOW);
    });

    it('wheel during a drag is consumed without moving', () => {
        const { c } = setup();
        c.pointerDown(0);
        c.pointerMove(15);
        expect(c.wheel(30, 0, noMods)).toBe(true);
        expect(c.center).toBe(NOW - MS_PER_HOUR);
    });

    describe('with fake timers', () => {
        beforeEach(() => jest.useFakeTimers());
        afterEach(() => jest.useRealTimers());

        it('wheel settles 150 ms after the last event', () => {
            const { c, cb } = setup();
            c.wheel(15, 0, noMods);
            jest.advanceTimersByTime(100);
            c.wheel(15, 0, noMods);
            jest.advanceTimersByTime(100);
            expect(cb.onSettle).not.toHaveBeenCalled();
            jest.advanceTimersByTime(50);
            expect(cb.onSettle).toHaveBeenCalledTimes(1);
            expect(cb.onSettle).toHaveBeenCalledWith(NOW + 2 * MS_PER_HOUR);
        });

        it('wheel stops a glide, and a press cancels the pending wheel settle', () => {
            const { c, cb, clock } = setup();
            flick(c, clock);
            clock.flushFrames(50);
            c.wheel(15, 0, noMods);
            expect(c.isGliding()).toBe(false);
            expect(clock.pending).toBe(0);

            c.pointerDown(0);
            jest.advanceTimersByTime(500);
            expect(cb.onSettle).not.toHaveBeenCalled();
            c.pointerUp(0);
            expect(cb.onSettle).toHaveBeenCalledTimes(1);
        });

        it('dispose clears a pending wheel settle', () => {
            const { c, cb } = setup();
            c.wheel(15, 0, noMods);
            c.dispose();
            jest.advanceTimersByTime(500);
            expect(cb.onSettle).not.toHaveBeenCalled();
        });

        it('a key animation replaces a pending wheel settle', () => {
            const { c, cb } = setup();
            c.wheel(15, 0, noMods);
            c.key('Home');
            // The animation replaced the wheel settle.
            jest.advanceTimersByTime(500);
            expect(cb.onSettle).not.toHaveBeenCalled();
        });
    });

    it('ArrowRight animates +3 h; Home recenters and restores following', () => {
        const { c, cb, clock } = setup();
        expect(c.key('ArrowRight')).toBe(true);
        expect(c.following).toBe(false);
        clock.flushFrames(128);
        // Ease-out cubic: past the halfway point at half the duration.
        expect(c.center).toBeGreaterThan(NOW + 1.5 * MS_PER_HOUR);
        expect(c.center).toBeLessThan(NOW + 3 * MS_PER_HOUR);
        expect(cb.onSettle).not.toHaveBeenCalled();
        clock.flushFrames(200);
        expect(c.center).toBe(NOW + 3 * MS_PER_HOUR);
        expect(cb.onSettle).toHaveBeenCalledTimes(1);
        expect(cb.onSettle).toHaveBeenCalledWith(NOW + 3 * MS_PER_HOUR);
        expect(clock.pending).toBe(0);

        expect(c.key('Home')).toBe(true);
        expect(c.following).toBe(true);
        expect(cb.onFollowingChange).toHaveBeenLastCalledWith(true);
        clock.flushFrames(RECENTER_ANIM_MS + 32);
        expect(c.center).toBe(NOW);
        expect(cb.onSettle).toHaveBeenCalledTimes(2);
        expect(cb.onSettle).toHaveBeenLastCalledWith(NOW);
    });

    it('ArrowLeft animates -3 h; repeated presses accumulate; other keys are not handled', () => {
        const { c, cb, clock } = setup();
        expect(c.key('ArrowLeft')).toBe(true);
        clock.flushFrames(64);
        expect(c.key('ArrowLeft')).toBe(true);
        clock.flushFrames(400);
        expect(c.center).toBe(NOW - 6 * MS_PER_HOUR);
        expect(cb.onSettle).toHaveBeenCalledTimes(1);
        expect(c.key('a')).toBe(false);
        expect(c.key('ArrowUp')).toBe(false);
    });

    it('recenter from 10 days away jumps to 6 h away first, then animates', () => {
        const past = setup(NOW - 10 * MS_PER_DAY);
        past.c.recenter();
        expect(past.cb.onMove.mock.calls[0][0]).toBe(NOW - 6 * MS_PER_HOUR);
        past.clock.flushFrames(16);
        expect(past.c.center).toBeGreaterThan(NOW - 6 * MS_PER_HOUR);
        past.clock.flushFrames(RECENTER_ANIM_MS + 16);
        expect(past.c.center).toBe(NOW);
        expect(past.cb.onSettle).toHaveBeenCalledTimes(1);
        expect(past.cb.onSettle).toHaveBeenCalledWith(NOW);

        const future = setup(NOW + 10 * MS_PER_DAY);
        future.c.recenter();
        expect(future.cb.onMove.mock.calls[0][0]).toBe(NOW + 6 * MS_PER_HOUR);

        const near = setup(NOW - 5 * MS_PER_HOUR);
        near.c.recenter();
        expect(near.cb.onMove).not.toHaveBeenCalled();
        near.clock.flushFrames(16);
        const first = near.cb.onMove.mock.calls[0][0];
        expect(first).toBeGreaterThan(NOW - 5 * MS_PER_HOUR);
        expect(first).toBeLessThan(NOW);
    });

    it('recenter stops a glide and restores following', () => {
        const { c, cb, clock } = setup();
        flick(c, clock);
        expect(c.following).toBe(false);
        c.recenter();
        expect(c.isGliding()).toBe(false);
        expect(c.following).toBe(true);
        clock.flushFrames(RECENTER_ANIM_MS + 32);
        expect(c.center).toBe(NOW);
        expect(cb.onSettle).toHaveBeenCalledTimes(1);
    });

    it('followTo moves center only while following and idle', () => {
        const { c, cb, clock } = setup();
        c.followTo(NOW + 60_000);
        expect(c.center).toBe(NOW + 60_000);
        expect(cb.onMove).toHaveBeenLastCalledWith(NOW + 60_000);
        expect(cb.onSettle).toHaveBeenLastCalledWith(NOW + 60_000);

        // Pressed but not yet dragging: still following, but not idle.
        c.pointerDown(0);
        c.followTo(NOW + 120_000);
        expect(c.center).toBe(NOW + 60_000);
        c.pointerUp(0);

        // Not following after a wheel pan.
        c.wheel(15, 0, noMods);
        const panned = c.center;
        c.followTo(NOW + 180_000);
        expect(c.center).toBe(panned);

        // Following again, but animating.
        clock.wall = NOW + 180_000;
        c.recenter();
        const settles = cb.onSettle.mock.calls.length;
        clock.flushFrames(16);
        const mid = c.center;
        c.followTo(NOW + 999_999);
        expect(c.center).toBe(mid);
        clock.flushFrames(RECENTER_ANIM_MS + 16);
        expect(c.center).toBe(NOW + 180_000);
        expect(cb.onSettle.mock.calls.length).toBe(settles + 1);

        c.followTo(NOW + 240_000);
        expect(c.center).toBe(NOW + 240_000);
    });

    it('a tap calls neither onDragStart nor onSettle', () => {
        const { c, cb, clock } = setup();
        c.pointerDown(100);
        clock.advance(50);
        expect(c.pointerMove(102)).toBe(false);
        c.pointerUp(102);
        expect(cb.onDragStart).not.toHaveBeenCalled();
        expect(cb.onSettle).not.toHaveBeenCalled();
        expect(cb.onMove).not.toHaveBeenCalled();
        expect(cb.onGlideTarget).not.toHaveBeenCalled();
        expect(c.following).toBe(true);
    });

    it('dispose stops a glide', () => {
        const { c, cb, clock } = setup();
        flick(c, clock);
        c.dispose();
        expect(clock.pending).toBe(0);
        expect(c.isGliding()).toBe(false);
        clock.flushFrames(500);
        expect(cb.onSettle).not.toHaveBeenCalled();
    });
});

/** Drags right 200 px at 2 px/ms without releasing. */
function flickWithoutRelease(c: PanController, clock: FakeClock): void {
    c.pointerDown(0);
    for (let i = 1; i <= 10; i++) {
        clock.advance(10);
        c.pointerMove(i * 20);
    }
}
