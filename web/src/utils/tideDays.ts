import { TideExtreme, TidePrediction } from '@/context/TideContext';
import { OffsetLookup } from '@/utils/dateTime';

/** Predictions and extremes for one station-local calendar day. */
export interface DayData {
    predictions: TidePrediction[];
    extremes: TideExtreme[];
}

export type DayStatus = 'loading' | 'loaded' | 'error';

/** Inclusive range of station-local day keys. */
export interface Chunk {
    startKey: string;
    endKey: string;
}

const MS_PER_HOUR = 3600000;
const MS_PER_DAY = 86400000;

const keyToUtcMs = (dayKey: string): number => {
    const [y, m, d] = dayKey.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
};

/** Day key (YYYY-MM-DD) of a zoneless station wall-clock string. */
export const dayKeyOf = (localTime: string): string => localTime.slice(0, 10);

/** Station-local day key of an instant, using the station's offset at that instant. */
export const dayKeyAt = (t: number, offsetAt: OffsetLookup): string =>
    new Date(t + offsetAt(t) * 1000).toISOString().slice(0, 10);

/** Adds (or subtracts) whole calendar days to a day key. */
export const addDays = (dayKey: string, n: number): string =>
    new Date(keyToUtcMs(dayKey) + n * MS_PER_DAY).toISOString().slice(0, 10);

/** All day keys from startKey to endKey, inclusive. */
export const dayKeysBetween = (startKey: string, endKey: string): string[] => {
    const keys: string[] = [];
    for (let k = startKey; k <= endKey; k = addDays(k, 1)) {
        keys.push(k);
    }
    return keys;
};

/** The instant of 00:00 station wall clock on the given day. */
export const stationMidnightOf = (dayKey: string, offsetAt: OffsetLookup): number => {
    const wall = keyToUtcMs(dayKey);
    const guess = wall - offsetAt(wall) * 1000;
    return wall - offsetAt(guess) * 1000;
};

/** The instant of 12:00 station wall clock on the given day. */
export const stationNoonOf = (dayKey: string, offsetAt: OffsetLookup): number => {
    const wall = keyToUtcMs(dayKey) + 12 * MS_PER_HOUR;
    const guess = wall - offsetAt(wall) * 1000;
    return wall - offsetAt(guess) * 1000;
};

/** Groups points by the date in their localTime; each list is sorted by timestamp. */
export const splitByDay = (
    predictions: readonly TidePrediction[],
    extremes: readonly TideExtreme[],
): Map<string, DayData> => {
    const days = new Map<string, DayData>();
    const ensure = (key: string): DayData => {
        let day = days.get(key);
        if (!day) {
            day = { predictions: [], extremes: [] };
            days.set(key, day);
        }
        return day;
    };
    for (const p of predictions) ensure(dayKeyOf(p.localTime)).predictions.push(p);
    for (const e of extremes) ensure(dayKeyOf(e.localTime)).extremes.push(e);
    for (const day of days.values()) {
        day.predictions.sort((a, b) => a.timestamp - b.timestamp);
        day.extremes.sort((a, b) => a.timestamp - b.timestamp);
    }
    return days;
};

/** Keys strictly between the first and last key (edge days may be partial). */
export const completeSeedDays = (days: ReadonlyMap<string, DayData>): string[] => {
    const keys = [...days.keys()].sort();
    return keys.slice(1, -1);
};

/** Groups missing day keys into runs of consecutive days, each at most maxDays long. */
export const planChunks = (missingKeys: readonly string[], maxDays = 7): Chunk[] => {
    const sorted = [...missingKeys].sort();
    const chunks: Chunk[] = [];
    let current: Chunk | null = null;
    let length = 0;
    for (const key of sorted) {
        if (current && addDays(current.endKey, 1) === key && length < maxDays) {
            current.endKey = key;
            length++;
        } else {
            current = { startKey: key, endKey: key };
            chunks.push(current);
            length = 1;
        }
    }
    return chunks;
};

/** Station wall-clock request range covering the chunk's days. */
export const chunkRequest = (chunk: Chunk): { startDateTime: string; endDateTime: string } => ({
    startDateTime: `${chunk.startKey}T00:00:00`,
    endDateTime: `${addDays(chunk.endKey, 1)}T00:00:00`,
});

const mergeByTimestamp = <T extends { timestamp: number }>(a: readonly T[], b: readonly T[]): T[] => {
    const byTs = new Map<number, T>();
    for (const x of a) byTs.set(x.timestamp, x);
    for (const x of b) byTs.set(x.timestamp, x);
    return [...byTs.values()].sort((x, y) => x.timestamp - y.timestamp);
};

/** Union of two day payloads by timestamp (b wins), sorted. */
export const mergeDay = (a: DayData | undefined, b: DayData): DayData => ({
    predictions: mergeByTimestamp(a?.predictions ?? [], b.predictions),
    extremes: mergeByTimestamp(a?.extremes ?? [], b.extremes),
});

// Views over one float64, for hashing a number's exact bits.
const hashF64 = new Float64Array(1);
const hashU32 = new Uint32Array(hashF64.buffer);
const FNV_PRIME = 0x01000193;

/** FNV-1a step over both 32-bit words of `v`'s float64 bits. */
const mixNumber = (h: number, v: number): number => {
    hashF64[0] = v;
    h = Math.imul(h ^ hashU32[0], FNV_PRIME);
    return Math.imul(h ^ hashU32[1], FNV_PRIME);
};

/**
 * Content key for a set of points: counts plus a hash of every timestamp,
 * height, and extreme type. Each FNV step is a bijection of the running
 * hash, so changing any single value always changes the key. A merge can
 * replace a point's height at the same timestamp, so counts and endpoint
 * timestamps alone are not enough.
 */
export const dataSignature = (data: DayData): string => {
    let h = 0x811c9dc5;
    for (const p of data.predictions) {
        h = mixNumber(mixNumber(h, p.timestamp), p.height);
    }
    for (const e of data.extremes) {
        h = mixNumber(mixNumber(mixNumber(h, e.timestamp), e.height), e.type === 'HIGH' ? 1 : 0);
    }
    return `${data.predictions.length},${data.extremes.length},${(h >>> 0).toString(36)}`;
};
