/**
 * Moon phases, distance, illumination and perigee/apogee, from Jean Meeus,
 * "Astronomical Algorithms" (2nd ed.). Pure functions; every time is UTC epoch ms.
 *
 * Meeus works in Julian Ephemeris Days (TT). We convert with a fixed
 * ΔT = TT − UT of 69 s, which is right to about a second for the 2020s.
 */

export type PhaseKind = 'new' | 'first' | 'full' | 'last';
export type ApsisKind = 'perigee' | 'apogee';
export interface PhaseEvent {
    t: number;
    kind: PhaseKind;
    distanceKm: number;
}
export interface ApsisEvent {
    t: number;
    kind: ApsisKind;
    distanceKm: number;
}

/** A new or full moon closer than this (geocentric km) drives a king tide. */
export const KING_TIDE_KM = 361_000;

const MS_PER_DAY = 86_400_000;
const JD_UNIX_EPOCH = 2440587.5;
const DELTA_T_DAYS = 69 / 86_400;
const EARTH_RADIUS_KM = 6378.14;
const AU_KM = 149_597_870.7;
const DEG = Math.PI / 180;

const sinD = (x: number) => Math.sin(x * DEG);
const cosD = (x: number) => Math.cos(x * DEG);
const norm360 = (x: number) => ((x % 360) + 360) % 360;

const jdeFromMs = (t: number) => t / MS_PER_DAY + JD_UNIX_EPOCH + DELTA_T_DAYS;
const msFromJde = (jde: number) => Math.round((jde - DELTA_T_DAYS - JD_UNIX_EPOCH) * MS_PER_DAY);

// ---------------------------------------------------------------------------
// Chapter 47: position of the Moon.

// Table 47.A: multiples of D, M, M', F; Σl coefficient (1e-6 deg, sine);
// Σr coefficient (1e-3 km, cosine).
const TABLE_47A: readonly (readonly [number, number, number, number, number, number])[] = [
    [0, 0, 1, 0, 6288774, -20905355],
    [2, 0, -1, 0, 1274027, -3699111],
    [2, 0, 0, 0, 658314, -2955968],
    [0, 0, 2, 0, 213618, -569925],
    [0, 1, 0, 0, -185116, 48888],
    [0, 0, 0, 2, -114332, -3149],
    [2, 0, -2, 0, 58793, 246158],
    [2, -1, -1, 0, 57066, -152138],
    [2, 0, 1, 0, 53322, -170733],
    [2, -1, 0, 0, 45758, -204586],
    [0, 1, -1, 0, -40923, -129620],
    [1, 0, 0, 0, -34720, 108743],
    [0, 1, 1, 0, -30383, 104755],
    [2, 0, 0, -2, 15327, 10321],
    [0, 0, 1, 2, -12528, 0],
    [0, 0, 1, -2, 10980, 79661],
    [4, 0, -1, 0, 10675, -34782],
    [0, 0, 3, 0, 10034, -23210],
    [4, 0, -2, 0, 8548, -21636],
    [2, 1, -1, 0, -7888, 24208],
    [2, 1, 0, 0, -6766, 30824],
    [1, 0, -1, 0, -5163, -8379],
    [1, 1, 0, 0, 4987, -16675],
    [2, -1, 1, 0, 4036, -12831],
    [2, 0, 2, 0, 3994, -10445],
    [4, 0, 0, 0, 3861, -11650],
    [2, 0, -3, 0, 3665, 14403],
    [0, 1, -2, 0, -2689, -7003],
    [2, 0, -1, 2, -2602, 0],
    [2, -1, -2, 0, 2390, 10056],
    [1, 0, 1, 0, -2348, 6322],
    [2, -2, 0, 0, 2236, -9884],
    [0, 1, 2, 0, -2120, 5751],
    [0, 2, 0, 0, -2069, 0],
    [2, -2, -1, 0, 2048, -4950],
    [2, 0, 1, -2, -1773, 4130],
    [2, 0, 0, 2, -1595, 0],
    [4, -1, -1, 0, 1215, -3958],
    [0, 0, 2, 2, -1110, 0],
    [3, 0, -1, 0, -892, 3258],
    [2, 1, 1, 0, -810, 2616],
    [4, -1, -2, 0, 759, -1897],
    [0, 2, -1, 0, -713, -2117],
    [2, 2, -1, 0, -700, 2354],
    [2, 1, -2, 0, 691, 0],
    [2, -1, 0, -2, 596, 0],
    [4, 0, 1, 0, 549, -1423],
    [0, 0, 4, 0, 537, -1117],
    [4, -1, 0, 0, 520, -1571],
    [1, 0, -2, 0, -487, -1739],
    [2, 1, 0, -2, -399, 0],
    [0, 0, 2, -2, -381, -4421],
    [1, 1, 1, 0, 351, 0],
    [3, 0, -2, 0, -340, 0],
    [4, 0, -3, 0, 330, 0],
    [2, -1, 2, 0, 327, 0],
    [0, 2, 1, 0, -323, 1165],
    [1, 1, -1, 0, 299, 0],
    [2, 0, 3, 0, 294, 0],
    [2, 0, -1, -2, 0, 8752],
];

// Table 47.B, leading terms: multiples of D, M, M', F; Σb coefficient
// (1e-6 deg, sine). The dropped terms are each under 0.002°, far below what
// the illumination needs.
const TABLE_47B: readonly (readonly [number, number, number, number, number])[] = [
    [0, 0, 0, 1, 5128122],
    [0, 0, 1, 1, 280602],
    [0, 0, 1, -1, 277693],
    [2, 0, 0, -1, 173237],
    [2, 0, -1, 1, 55413],
    [2, 0, -1, -1, 46271],
    [2, 0, 0, 1, 32573],
    [0, 0, 2, 1, 17198],
    [2, 0, 1, -1, 9266],
    [0, 0, 2, -1, 8822],
    [2, -1, 0, -1, 8216],
    [2, 0, -2, -1, 4324],
    [2, 0, 1, 1, 4200],
    [2, 1, 0, -1, -3359],
    [2, -1, -1, 1, 2463],
    [2, -1, 0, 1, 2211],
    [2, -1, -1, -1, 2065],
    [0, 1, -1, -1, -1870],
    [4, 0, -1, -1, 1828],
    [0, 1, 0, 1, -1794],
];

interface MoonPosition {
    /** Geocentric ecliptic longitude, degrees (mean equinox of date). */
    lambda: number;
    /** Geocentric ecliptic latitude, degrees. */
    beta: number;
    /** Distance between the centres of Earth and Moon, km. */
    distanceKm: number;
}

/** Meeus ch. 47 (Σl and Σr complete, Σb leading terms), at a JDE. */
function moonPosition(jde: number): MoonPosition {
    const T = (jde - 2451545) / 36525;
    const T2 = T * T;
    const T3 = T2 * T;
    const T4 = T3 * T;
    const Lp = 218.3164477 + 481267.88123421 * T - 0.0015786 * T2 + T3 / 538841 - T4 / 65194000;
    const D = 297.8501921 + 445267.1114034 * T - 0.0018819 * T2 + T3 / 545868 - T4 / 113065000;
    const M = 357.5291092 + 35999.0502909 * T - 0.0001536 * T2 + T3 / 24490000;
    const Mp = 134.9633964 + 477198.8675055 * T + 0.0087414 * T2 + T3 / 69699 - T4 / 14712000;
    const F = 93.272095 + 483202.0175233 * T - 0.0036539 * T2 - T3 / 3526000 + T4 / 863310000;
    const A1 = 119.75 + 131.849 * T;
    const A2 = 53.09 + 479264.29 * T;
    const A3 = 313.45 + 481266.484 * T;
    const E = 1 - 0.002516 * T - 0.0000074 * T2;
    const eFactor = (m: number) => (m === 0 ? 1 : Math.abs(m) === 1 ? E : E * E);

    let sl = 0;
    let sr = 0;
    for (const [d, m, mp, f, l, r] of TABLE_47A) {
        const arg = d * D + m * M + mp * Mp + f * F;
        const e = eFactor(m);
        sl += l * e * sinD(arg);
        sr += r * e * cosD(arg);
    }
    let sb = 0;
    for (const [d, m, mp, f, b] of TABLE_47B) {
        sb += b * eFactor(m) * sinD(d * D + m * M + mp * Mp + f * F);
    }
    sl += 3958 * sinD(A1) + 1962 * sinD(Lp - F) + 318 * sinD(A2);
    sb +=
        -2235 * sinD(Lp) +
        382 * sinD(A3) +
        175 * sinD(A1 - F) +
        175 * sinD(A1 + F) +
        127 * sinD(Lp - Mp) -
        115 * sinD(Lp + Mp);

    return {
        lambda: norm360(Lp + sl / 1e6),
        beta: sb / 1e6,
        distanceKm: 385000.56 + sr / 1000,
    };
}

/** Meeus ch. 25 low-precision Sun: true geometric longitude (deg) and distance (km). */
function sunPosition(jde: number): { lambda: number; distanceKm: number } {
    const T = (jde - 2451545) / 36525;
    const T2 = T * T;
    const L0 = 280.46646 + 36000.76983 * T + 0.0003032 * T2;
    const M = 357.52911 + 35999.05029 * T - 0.0001537 * T2;
    const e = 0.016708634 - 0.000042037 * T - 0.0000001267 * T2;
    const C =
        (1.914602 - 0.004817 * T - 0.000014 * T2) * sinD(M) +
        (0.019993 - 0.000101 * T) * sinD(2 * M) +
        0.000289 * sinD(3 * M);
    const nu = M + C;
    const R = (1.000001018 * (1 - e * e)) / (1 + e * cosD(nu));
    return { lambda: norm360(L0 + C), distanceKm: R * AU_KM };
}

/** Geocentric Earth–Moon distance in km at UTC ms `t` (Meeus ch. 47). */
export function moonDistanceKm(t: number): number {
    return moonPosition(jdeFromMs(t)).distanceKm;
}

/**
 * Illuminated fraction and phase at UTC ms `t` (Meeus ch. 48, using the ch. 47
 * Moon and the ch. 25 Sun). `phase` is the Moon−Sun elongation in longitude
 * as a fraction of a turn: 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter.
 */
export function moonIllumination(t: number): { fraction: number; phase: number } {
    const jde = jdeFromMs(t);
    const moon = moonPosition(jde);
    const sun = sunPosition(jde);
    const elong = norm360(moon.lambda - sun.lambda);
    // Geocentric elongation ψ (48.2) and phase angle i (48.3).
    const psi = Math.acos(cosD(moon.beta) * cosD(elong));
    const i = Math.atan2(sun.distanceKm * Math.sin(psi), moon.distanceKm - sun.distanceKm * Math.cos(psi));
    return { fraction: (1 + Math.cos(i)) / 2, phase: elong / 360 };
}

// ---------------------------------------------------------------------------
// Chapter 49: phases of the Moon.

const PHASE_KINDS: readonly PhaseKind[] = ['new', 'first', 'full', 'last'];
const SYNODIC_MONTH = 29.530588861;
const PHASE_EPOCH_JDE = 2451550.09766;

// [coefficient, E power, M multiple, M' multiple, F multiple, Ω multiple].
type PeriodicTerm = readonly [number, number, number, number, number, number];

const NEW_TERMS: readonly PeriodicTerm[] = [
    [-0.4072, 0, 0, 1, 0, 0],
    [0.17241, 1, 1, 0, 0, 0],
    [0.01608, 0, 0, 2, 0, 0],
    [0.01039, 0, 0, 0, 2, 0],
    [0.00739, 1, -1, 1, 0, 0],
    [-0.00514, 1, 1, 1, 0, 0],
    [0.00208, 2, 2, 0, 0, 0],
    [-0.00111, 0, 0, 1, -2, 0],
    [-0.00057, 0, 0, 1, 2, 0],
    [0.00056, 1, 1, 2, 0, 0],
    [-0.00042, 0, 0, 3, 0, 0],
    [0.00042, 1, 1, 0, 2, 0],
    [0.00038, 1, 1, 0, -2, 0],
    [-0.00024, 1, -1, 2, 0, 0],
    [-0.00017, 0, 0, 0, 0, 1],
    [-0.00007, 0, 2, 1, 0, 0],
    [0.00004, 0, 0, 2, -2, 0],
    [0.00004, 0, 3, 0, 0, 0],
    [0.00003, 0, 1, 1, -2, 0],
    [0.00003, 0, 0, 2, 2, 0],
    [-0.00003, 0, 1, 1, 2, 0],
    [0.00003, 0, -1, 1, 2, 0],
    [-0.00002, 0, -1, 1, -2, 0],
    [-0.00002, 0, 1, 3, 0, 0],
    [0.00002, 0, 0, 4, 0, 0],
];

const FULL_TERMS: readonly PeriodicTerm[] = [
    [-0.40614, 0, 0, 1, 0, 0],
    [0.17302, 1, 1, 0, 0, 0],
    [0.01614, 0, 0, 2, 0, 0],
    [0.01043, 0, 0, 0, 2, 0],
    [0.00734, 1, -1, 1, 0, 0],
    [-0.00515, 1, 1, 1, 0, 0],
    [0.00209, 2, 2, 0, 0, 0],
    ...NEW_TERMS.slice(7),
];

const QUARTER_TERMS: readonly PeriodicTerm[] = [
    [-0.62801, 0, 0, 1, 0, 0],
    [0.17172, 1, 1, 0, 0, 0],
    [-0.01183, 1, 1, 1, 0, 0],
    [0.00862, 0, 0, 2, 0, 0],
    [0.00804, 0, 0, 0, 2, 0],
    [0.00454, 1, -1, 1, 0, 0],
    [0.00204, 2, 2, 0, 0, 0],
    [-0.0018, 0, 0, 1, -2, 0],
    [-0.0007, 0, 0, 1, 2, 0],
    [-0.0004, 0, 0, 3, 0, 0],
    [-0.00034, 1, -1, 2, 0, 0],
    [0.00032, 1, 1, 0, 2, 0],
    [0.00032, 1, 1, 0, -2, 0],
    [-0.00028, 2, 2, 1, 0, 0],
    [0.00027, 1, 1, 2, 0, 0],
    [-0.00017, 0, 0, 0, 0, 1],
    [-0.00005, 0, -1, 1, -2, 0],
    [0.00004, 0, 0, 2, 2, 0],
    [-0.00004, 0, 1, 1, 2, 0],
    [0.00004, 0, -2, 1, 0, 0],
    [0.00003, 0, 1, 1, -2, 0],
    [0.00003, 0, 3, 0, 0, 0],
    [0.00002, 0, 0, 2, -2, 0],
    [0.00002, 0, -1, 1, 2, 0],
    [-0.00002, 0, 1, 3, 0, 0],
];

// Planetary arguments A1..A14: [constant, k rate, amplitude in days].
const PLANETARY_TERMS: readonly (readonly [number, number, number])[] = [
    [299.77, 0.107408, 0.000325],
    [251.88, 0.016321, 0.000165],
    [251.83, 26.651886, 0.000164],
    [349.42, 36.412478, 0.000126],
    [84.66, 18.206239, 0.00011],
    [141.74, 53.303771, 0.000062],
    [207.14, 2.453732, 0.00006],
    [154.84, 7.30686, 0.000056],
    [34.52, 27.261239, 0.000047],
    [207.19, 0.121824, 0.000042],
    [291.34, 1.844379, 0.00004],
    [161.72, 24.198154, 0.000037],
    [239.56, 25.513099, 0.000035],
    [331.55, 3.592518, 0.000023],
];

/** JDE of the phase with lunation number `k` (integer new, +.25 first, +.5 full, +.75 last). */
function phaseJde(k: number, kind: PhaseKind): number {
    const T = k / 1236.85;
    const T2 = T * T;
    const T3 = T2 * T;
    const T4 = T3 * T;
    let jde =
        PHASE_EPOCH_JDE + SYNODIC_MONTH * k + 0.00015437 * T2 - 0.00000015 * T3 + 0.00000000073 * T4;
    const E = 1 - 0.002516 * T - 0.0000074 * T2;
    const M = 2.5534 + 29.1053567 * k - 0.0000014 * T2 - 0.00000011 * T3;
    const Mp = 201.5643 + 385.81693528 * k + 0.0107582 * T2 + 0.00001238 * T3 - 0.000000058 * T4;
    const F = 160.7108 + 390.67050284 * k - 0.0016118 * T2 - 0.00000227 * T3 + 0.000000011 * T4;
    const Om = 124.7746 - 1.56375588 * k + 0.0020672 * T2 + 0.00000215 * T3;

    const terms = kind === 'new' ? NEW_TERMS : kind === 'full' ? FULL_TERMS : QUARTER_TERMS;
    for (const [c, ePow, m, mp, f, om] of terms) {
        jde += c * E ** ePow * sinD(m * M + mp * Mp + f * F + om * Om);
    }
    if (kind === 'first' || kind === 'last') {
        const W =
            0.00306 -
            0.00038 * E * cosD(M) +
            0.00026 * cosD(Mp) -
            0.00002 * cosD(Mp - M) +
            0.00002 * cosD(Mp + M) +
            0.00002 * cosD(2 * F);
        jde += kind === 'first' ? W : -W;
    }
    jde += PLANETARY_TERMS.reduce((s, [a0, rate, amp], idx) => {
        const arg = a0 + rate * k - (idx === 0 ? 0.009173 * T2 : 0);
        return s + amp * sinD(arg);
    }, 0);
    return jde;
}

/**
 * Principal phases (new, first quarter, full, last quarter) with
 * `start <= t < end`, ascending (Meeus ch. 49). `distanceKm` is the
 * ch. 47 distance at the phase instant.
 */
export function moonPhaseEvents(start: number, end: number): PhaseEvent[] {
    if (!(end > start)) return [];
    const quarterOf = (t: number) => ((jdeFromMs(t) - PHASE_EPOCH_JDE) / SYNODIC_MONTH) * 4;
    const first = Math.floor(quarterOf(start)) - 4;
    const last = Math.ceil(quarterOf(end)) + 4;
    const events: PhaseEvent[] = [];
    for (let q = first; q <= last; q++) {
        const kind = PHASE_KINDS[((q % 4) + 4) % 4];
        const t = msFromJde(phaseJde(q / 4, kind));
        if (t >= start && t < end) events.push({ t, kind, distanceKm: moonDistanceKm(t) });
    }
    return events.sort((a, b) => a.t - b.t);
}

// ---------------------------------------------------------------------------
// Chapter 50: perigee and apogee.

const ANOMALISTIC_MONTH = 27.55454989;
const APSIS_EPOCH_JDE = 2451534.6698;

// [coefficient (days), T coefficient, D multiple, M multiple, F multiple].
type ApsisTerm = readonly [number, number, number, number, number];

const PERIGEE_TIME: readonly ApsisTerm[] = [
    [-1.6769, 0, 2, 0, 0],
    [0.4589, 0, 4, 0, 0],
    [-0.1856, 0, 6, 0, 0],
    [0.0883, 0, 8, 0, 0],
    [-0.0773, 0.00019, 2, -1, 0],
    [0.0502, -0.00013, 0, 1, 0],
    [-0.046, 0, 10, 0, 0],
    [0.0422, -0.00011, 4, -1, 0],
    [-0.0256, 0, 6, -1, 0],
    [0.0253, 0, 12, 0, 0],
    [0.0237, 0, 1, 0, 0],
    [0.0162, 0, 8, -1, 0],
    [-0.0145, 0, 14, 0, 0],
    [0.0129, 0, 0, 0, 2],
    [-0.0112, 0, 3, 0, 0],
    [-0.0104, 0, 10, -1, 0],
    [0.0086, 0, 16, 0, 0],
    [0.0069, 0, 12, -1, 0],
    [0.0066, 0, 5, 0, 0],
    [-0.0053, 0, 2, 0, 2],
    [-0.0052, 0, 18, 0, 0],
    [-0.0046, 0, 14, -1, 0],
    [-0.0041, 0, 7, 0, 0],
    [0.004, 0, 2, 1, 0],
    [0.0032, 0, 20, 0, 0],
    [-0.0032, 0, 1, 1, 0],
    [0.0031, 0, 16, -1, 0],
    [-0.0029, 0, 4, 1, 0],
    [0.0027, 0, 9, 0, 0],
    [0.0027, 0, 4, 0, 2],
    [-0.0027, 0, 2, -2, 0],
    [0.0024, 0, 4, -2, 0],
    [-0.0021, 0, 6, -2, 0],
    [-0.0021, 0, 22, 0, 0],
    [-0.0021, 0, 18, -1, 0],
    [0.0019, 0, 6, 1, 0],
    [-0.0018, 0, 11, 0, 0],
    [-0.0014, 0, 8, 1, 0],
    [-0.0014, 0, 4, 0, -2],
    [-0.0014, 0, 6, 0, 2],
    [0.0014, 0, 3, 1, 0],
    [-0.0014, 0, 5, 1, 0],
    [0.0013, 0, 13, 0, 0],
    [0.0013, 0, 20, -1, 0],
    [0.0011, 0, 3, 2, 0],
    [-0.0011, 0, 4, -2, 2],
    [-0.001, 0, 1, 2, 0],
    [-0.0009, 0, 22, -1, 0],
    [-0.0008, 0, 0, 0, 4],
    [0.0008, 0, 6, 0, -2],
    [0.0008, 0, 2, 1, -2],
    [0.0007, 0, 0, 2, 0],
    [0.0007, 0, 0, -1, 2],
    [0.0007, 0, 2, 0, 4],
    [-0.0006, 0, 0, -2, 2],
    [-0.0006, 0, 2, 2, -2],
    [0.0006, 0, 24, 0, 0],
    [0.0005, 0, 4, 0, -4],
    [0.0005, 0, 2, 2, 0],
    [-0.0004, 0, 1, -1, 0],
];

const APOGEE_TIME: readonly ApsisTerm[] = [
    [0.4392, 0, 2, 0, 0],
    [0.0684, 0, 4, 0, 0],
    [0.0456, -0.00011, 0, 1, 0],
    [0.0426, -0.00011, 2, -1, 0],
    [0.0212, 0, 0, 0, 2],
    [-0.0189, 0, 1, 0, 0],
    [0.0144, 0, 6, 0, 0],
    [0.0113, 0, 4, -1, 0],
    [0.0047, 0, 2, 0, 2],
    [0.0036, 0, 1, 1, 0],
    [0.0035, 0, 8, 0, 0],
    [0.0034, 0, 6, -1, 0],
    [-0.0034, 0, 2, 0, -2],
    [0.0022, 0, 2, -2, 0],
    [-0.0017, 0, 3, 0, 0],
    [0.0013, 0, 4, 0, 2],
    [0.0011, 0, 8, -1, 0],
    [0.001, 0, 4, -2, 0],
    [0.0009, 0, 10, 0, 0],
    [0.0007, 0, 3, 1, 0],
    [0.0006, 0, 0, 2, 0],
    [0.0005, 0, 2, 1, 0],
    [0.0005, 0, 2, 2, 0],
    [0.0004, 0, 6, 0, 2],
    [0.0004, 0, 6, -2, 0],
    [0.0004, 0, 10, -1, 0],
    [-0.0004, 0, 5, 0, 0],
    [-0.0004, 0, 4, 0, -2],
    [0.0003, 0, 0, 1, 2],
    [0.0003, 0, 12, 0, 0],
    [0.0003, 0, 2, -1, 2],
    [-0.0003, 0, 1, -1, 0],
];

// Parallax terms: [coefficient (arcsec), T coefficient, D, M, F multiples].
const PERIGEE_PARALLAX: readonly ApsisTerm[] = [
    [63.224, 0, 2, 0, 0],
    [-6.99, 0, 4, 0, 0],
    [2.834, -0.0071, 2, -1, 0],
    [1.927, 0, 6, 0, 0],
    [-1.263, 0, 1, 0, 0],
    [-0.702, 0, 8, 0, 0],
    [0.696, -0.0017, 0, 1, 0],
    [-0.69, 0, 0, 0, 2],
    [-0.629, 0.0016, 4, -1, 0],
    [-0.392, 0, 2, 0, -2],
    [0.297, 0, 10, 0, 0],
    [0.26, 0, 6, -1, 0],
    [0.201, 0, 3, 0, 0],
    [-0.161, 0, 2, 1, 0],
    [0.157, 0, 1, 1, 0],
    [-0.138, 0, 12, 0, 0],
    [-0.127, 0, 8, -1, 0],
    [0.104, 0, 2, 0, 2],
    [0.104, 0, 2, -2, 0],
    [-0.079, 0, 5, 0, 0],
    [0.068, 0, 14, 0, 0],
    [0.067, 0, 10, -1, 0],
    [0.054, 0, 4, 1, 0],
    [-0.038, 0, 12, -1, 0],
    [-0.038, 0, 4, -2, 0],
    [0.037, 0, 7, 0, 0],
    [-0.037, 0, 4, 0, 2],
    [-0.035, 0, 16, 0, 0],
    [-0.03, 0, 3, 1, 0],
    [0.029, 0, 1, -1, 0],
    [-0.025, 0, 6, 1, 0],
    [0.023, 0, 0, 2, 0],
    [0.023, 0, 14, -1, 0],
    [-0.023, 0, 2, 2, 0],
    [0.022, 0, 6, -2, 0],
    [-0.021, 0, 2, -1, -2],
    [-0.02, 0, 9, 0, 0],
    [0.019, 0, 18, 0, 0],
    [0.017, 0, 6, 0, 2],
    [0.014, 0, 0, -1, 2],
    [-0.014, 0, 16, -1, 0],
    [0.013, 0, 4, 0, -2],
    [0.012, 0, 8, 1, 0],
    [0.011, 0, 11, 0, 0],
    [0.01, 0, 5, 1, 0],
    [-0.01, 0, 20, 0, 0],
];

const APOGEE_PARALLAX: readonly ApsisTerm[] = [
    [-9.147, 0, 2, 0, 0],
    [-0.841, 0, 1, 0, 0],
    [0.697, 0, 0, 0, 2],
    [-0.656, 0.0016, 0, 1, 0],
    [0.355, 0, 4, 0, 0],
    [0.159, 0, 2, -1, 0],
    [0.127, 0, 1, 1, 0],
    [0.065, 0, 4, -1, 0],
    [0.052, 0, 6, 0, 0],
    [0.043, 0, 2, 1, 0],
    [0.031, 0, 2, 0, 2],
    [-0.023, 0, 2, 0, -2],
    [0.022, 0, 2, -2, 0],
    [0.019, 0, 2, 2, 0],
    [-0.016, 0, 0, 2, 0],
    [0.014, 0, 6, -1, 0],
    [0.01, 0, 8, 0, 0],
];

/** Perigee (integer `k`) or apogee (`k` + 0.5): JDE and distance in km (Meeus ch. 50). */
function apsis(k: number, kind: ApsisKind): { jde: number; distanceKm: number } {
    const T = k / 1325.55;
    const T2 = T * T;
    const T3 = T2 * T;
    const T4 = T3 * T;
    const D = 171.9179 + 335.9106046 * k - 0.0100383 * T2 - 0.00001156 * T3 + 0.000000055 * T4;
    const M = 347.3477 + 27.1577721 * k - 0.000813 * T2 - 0.000001 * T3;
    const F = 316.6109 + 364.5287911 * k - 0.0125053 * T2 - 0.0000148 * T3;
    const sum = (terms: readonly ApsisTerm[], fn: (x: number) => number) =>
        terms.reduce((s, [c, cT, d, m, f]) => s + (c + cT * T) * fn(d * D + m * M + f * F), 0);

    const perigee = kind === 'perigee';
    const jde =
        APSIS_EPOCH_JDE +
        ANOMALISTIC_MONTH * k -
        0.0006691 * T2 -
        0.000001098 * T3 +
        0.0000000052 * T4 +
        sum(perigee ? PERIGEE_TIME : APOGEE_TIME, sinD);
    const parallaxArcsec =
        (perigee ? 3629.215 : 3245.251) + sum(perigee ? PERIGEE_PARALLAX : APOGEE_PARALLAX, cosD);
    return { jde, distanceKm: EARTH_RADIUS_KM / sinD(parallaxArcsec / 3600) };
}

/**
 * Perigees and apogees with `start <= t < end`, ascending (Meeus ch. 50).
 * `distanceKm` comes from the chapter's parallax series.
 */
export function moonApsisEvents(start: number, end: number): ApsisEvent[] {
    if (!(end > start)) return [];
    const halfOf = (t: number) => ((jdeFromMs(t) - APSIS_EPOCH_JDE) / ANOMALISTIC_MONTH) * 2;
    const first = Math.floor(halfOf(start)) - 2;
    const last = Math.ceil(halfOf(end)) + 2;
    const events: ApsisEvent[] = [];
    for (let h = first; h <= last; h++) {
        const kind: ApsisKind = h % 2 === 0 ? 'perigee' : 'apogee';
        const { jde, distanceKm } = apsis(h / 2, kind);
        const t = msFromJde(jde);
        if (t >= start && t < end) events.push({ t, kind, distanceKm });
    }
    return events.sort((a, b) => a.t - b.t);
}

/** The first perigee or apogee strictly after UTC ms `t` (Meeus ch. 50). */
export function nextApsis(t: number): ApsisEvent {
    // Apsides are at most about 16 days apart, so a 32-day window always holds one.
    const next = moonApsisEvents(t, t + 32 * MS_PER_DAY).find((e) => e.t > t);
    return next as ApsisEvent;
}

/** A new or full moon closer than {@link KING_TIDE_KM}: a perigean spring ("king") tide. */
export function isKingTide(e: PhaseEvent): boolean {
    return (e.kind === 'new' || e.kind === 'full') && e.distanceKm < KING_TIDE_KM;
}
