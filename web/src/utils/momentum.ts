export const VELOCITY_WINDOW_MS = 100;
export const DECAY_PER_16MS = 0.95;
export const MIN_SPEED_PX_PER_MS = 0.02;
export const FLICK_MIN_SPEED_PX_PER_MS = 0.3;
export const SINGLE_FLICK_MAX_PX_PER_MS = 2;
export const FLICK_BOOST = 1.5;
export const FLICK_CHAIN_WINDOW_MS = 300;
export const MAX_SPEED_PX_PER_MS = 25;

/** Time constant (ms) of the continuous exponential decay. */
const TAU_MS = 16 / -Math.log(DECAY_PER_16MS);

/** A pointer sample: t in ms (performance clock), x in clientX px. */
export interface Sample {
    t: number;
    x: number;
}

/** Finger velocity in px/ms over the last VELOCITY_WINDOW_MS; positive is rightward. */
export const estimateVelocity = (samples: readonly Sample[]): number => {
    if (samples.length < 2) return 0;
    const last = samples[samples.length - 1];
    const recent = samples.filter((s) => last.t - s.t <= VELOCITY_WINDOW_MS);
    if (recent.length < 2) return 0;
    const first = recent[0];
    const dt = last.t - first.t;
    return dt > 0 ? (last.x - first.x) / dt : 0;
};

export interface PriorGlide {
    velocity: number;
    endedAt: number;
}

const clamp = (v: number, limit: number): number =>
    Math.max(-limit, Math.min(limit, v));

/** Initial glide velocity for a release; same-direction flicks in quick succession accelerate. */
export const releaseVelocity = (
    fingerVelocity: number,
    prior: PriorGlide | null,
    now: number,
): number => {
    if (Math.abs(fingerVelocity) < FLICK_MIN_SPEED_PX_PER_MS) return 0;
    let v = clamp(fingerVelocity, SINGLE_FLICK_MAX_PX_PER_MS);
    if (
        prior &&
        Math.sign(prior.velocity) === Math.sign(v) &&
        now - prior.endedAt <= FLICK_CHAIN_WINDOW_MS
    ) {
        v += prior.velocity * FLICK_BOOST;
    }
    return clamp(v, MAX_SPEED_PX_PER_MS);
};

/** Advances a glide by dtMs; frame-rate independent. */
export const stepGlide = (
    velocity: number,
    dtMs: number,
): { velocity: number; dx: number; done: boolean } => {
    const f = DECAY_PER_16MS ** (dtMs / 16);
    const next = velocity * f;
    return {
        velocity: next,
        dx: velocity * TAU_MS * (1 - f),
        done: Math.abs(next) < MIN_SPEED_PX_PER_MS,
    };
};

/** Signed distance (px) a glide at `velocity` would travel before stopping. */
export const predictStopDistance = (velocity: number): number =>
    velocity * TAU_MS;
