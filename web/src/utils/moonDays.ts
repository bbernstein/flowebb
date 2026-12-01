import {
    ApsisEvent,
    PhaseEvent,
    isKingTide,
    moonApsisEvents,
    moonDistanceKm,
    moonIllumination,
    moonPhaseEvents,
} from '@/utils/moon';
import { OffsetLookup } from '@/utils/dateTime';
import { stationNoonOf } from '@/utils/tideDays';

export const D_PERIGEE_KM = 356_500;
export const D_APOGEE_KM = 406_700;
export const R_MIN_PX = 8;
export const R_MAX_PX = 12;

const MS_PER_DAY = 86_400_000;

/** 0 at or beyond apogee distance, 1 at or inside perigee distance, linear between. */
export function closeness(km: number): number {
    const c = (D_APOGEE_KM - km) / (D_APOGEE_KM - D_PERIGEE_KM);
    return Math.min(1, Math.max(0, c));
}

/** Moon radius in px for a distance in km. */
export function moonRadius(km: number): number {
    return R_MIN_PX + (R_MAX_PX - R_MIN_PX) * closeness(km);
}

export interface MoonDay {
    key: string;
    noon: number;
    ref: number;
    cycle: number;
    fraction: number;
    waxing: boolean;
    distanceKm: number;
    radius: number;
    phase: PhaseEvent | null;
    apsis: ApsisEvent | null;
    king: boolean;
}

/** One moon model per station-local day. Days must be contiguous and ascending. */
export function moonDaysFor(
    days: readonly { key: string; start: number; end: number }[],
    offsetAt: OffsetLookup,
): MoonDay[] {
    if (days.length === 0) return [];
    const from = days[0].start - MS_PER_DAY;
    const to = days[days.length - 1].end + MS_PER_DAY;
    const phases = moonPhaseEvents(from, to);
    const apsides = moonApsisEvents(from, to);

    return days.map((day) => {
        const inDay = (t: number) => t >= day.start && t < day.end;
        const phase = phases.find((e) => inDay(e.t)) ?? null;
        const apsis = apsides.find((e) => inDay(e.t)) ?? null;
        const noon = stationNoonOf(day.key, offsetAt);
        const ref = phase?.t ?? apsis?.t ?? noon;
        const illumination = moonIllumination(ref);
        const cycle = illumination.phase;
        const distanceKm = phase?.distanceKm ?? apsis?.distanceKm ?? moonDistanceKm(ref);
        return {
            key: day.key,
            noon,
            ref,
            cycle,
            fraction: illumination.fraction,
            waxing: cycle < 0.5,
            distanceKm,
            radius: moonRadius(distanceKm),
            phase,
            apsis,
            king: phase !== null && isKingTide(phase),
        };
    });
}
