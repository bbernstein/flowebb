
/**
 * Formats a time in a timezone-aware way, handling Node version compatibility
 */
const formatTimeWithTimezone = (date: Date, offsetSeconds: number): string => {
    // Shift to station wall clock, then format as UTC so the browser's zone
    // (and its DST rules) never applies.
    const localDate = new Date(date.getTime() + (offsetSeconds * 1000));

    return localDate.toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
        timeZone: 'UTC'
    });
};

export const formatTime = (timestamp: number, timeZoneOffsetSeconds: number): string => {
    const date = new Date(timestamp);
    return formatTimeWithTimezone(date, timeZoneOffsetSeconds);
};

/**
 * Formats a time in the station's timezone
 * @param timestamp Unix timestamp in milliseconds
 * @param offsetSeconds Timezone offset in seconds
 * @returns Formatted time string in station's local timezone
 */
export const formatStationTime = (timestamp: number, offsetSeconds: number | null): string => {
    if (offsetSeconds !== null) {
        const date = new Date(timestamp);
        return formatTimeWithTimezone(date, offsetSeconds);
    }
    const date = new Date(timestamp);
    return date.toLocaleTimeString();
};

/**
 * Formats a full date and time in the station's timezone
 * @param timestamp Unix timestamp in milliseconds
 * @param offsetSeconds Timezone offset in seconds
 * @returns Formatted date and time string in station's local timezone
 */
export const formatStationDateTime = (timestamp: number, offsetSeconds: number | null): string => {
    const date = new Date(timestamp);
    if (offsetSeconds !== null) {
        // Convert to station's timezone
        const localDate = new Date(date.getTime() + (offsetSeconds * 1000));
        return localDate.toLocaleString('en-US', {
            weekday: 'short',
            day: '2-digit',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
            hour12: true,
            timeZone: 'UTC'
        });
    }
    return date.toLocaleString();
};

export interface DayBounds {
    startOfDay: Date;
    endOfDay: Date;
    startDateTime: string;
    endDateTime: string;
}

const MS_PER_HOUR = 60 * 60 * 1000;

/**
 * Gets the 48-hour window around a station's local day: from 12:00 (noon) on
 * the day before to 12:00 on the day after, in the station's local time.
 *
 * Uses pure UTC arithmetic, so the browser's timezone (and its DST rules) never
 * affects the result, and half-hour offsets are preserved.
 *
 * @param timestamp Unix timestamp in milliseconds
 * @param offsetSeconds Station timezone offset from UTC in seconds
 * @returns `startOfDay` / `endOfDay` are the real instants of the window edges;
 *   `startDateTime` / `endDateTime` are station-local wall-clock strings
 *   (YYYY-MM-DDTHH:mm:ss, no zone) as the API expects.
 */
export const getStationDayBounds = (timestamp: number, offsetSeconds: number): DayBounds => {
    const offsetMs = offsetSeconds * 1000;
    // Station wall-clock time encoded as a UTC instant, so the UTC getters read
    // the station's calendar fields and the browser's own zone never applies.
    const stationWall = new Date(timestamp + offsetMs);
    const midnightWallMs = Date.UTC(
        stationWall.getUTCFullYear(),
        stationWall.getUTCMonth(),
        stationWall.getUTCDate()
    );
    const startWallMs = midnightWallMs - 12 * MS_PER_HOUR;
    const endWallMs = startWallMs + 48 * MS_PER_HOUR;

    // YYYY-MM-DDTHH:mm:ss, station-local, no zone (what the API expects).
    const formatForApi = (wallMs: number) => new Date(wallMs).toISOString().slice(0, 19);

    return {
        startOfDay: new Date(startWallMs - offsetMs),
        endOfDay: new Date(endWallMs - offsetMs),
        startDateTime: formatForApi(startWallMs),
        endDateTime: formatForApi(endWallMs),
    };
};

/**
 * Formats a local time string from the API for display
 * @param localTime ISO formatted local time string from API
 * @returns Formatted time string
 */
export const formatDisplayTime = (localTime: string): string => {
    const date = new Date(localTime);
    return date.toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
    });
};

/**
 * Formats a full date and time for display
 * @param localTime ISO formatted local time string from API
 * @returns Formatted date and time string
 */
export const formatDisplayDateTime = (localTime: string): string => {
    const date = new Date(localTime);
    return date.toLocaleString('en-US', {
        weekday: 'short',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
    });
};

const LOCAL_TIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

/**
 * Derives a station's UTC offset (seconds) from one API point: its zoneless
 * station wall-clock `localTime` and its UTC-millisecond `timestamp`.
 * Parsed with Date.UTC, never `new Date(localTime)`, which uses the browser zone.
 * @returns offset in seconds, or null if localTime is unparseable
 */
export const offsetFromLocalTime = (localTime: string, timestamp: number): number | null => {
    const m = LOCAL_TIME_RE.exec(localTime);
    if (!m) {
        return null;
    }
    const wallMs = Date.UTC(
        Number(m[1]), Number(m[2]) - 1, Number(m[3]),
        Number(m[4]), Number(m[5]), m[6] ? Number(m[6]) : 0
    );
    const offset = Math.round((wallMs - timestamp) / 1000);
    // Bound to the range the backend validates; out-of-range fields (e.g. month 13)
    // roll over in Date.UTC into a finite but wrong offset.
    return Number.isFinite(offset) && offset >= -43200 && offset <= 50400 ? offset : null;
};

/** Returns the station UTC offset in seconds for a UTC-millisecond timestamp. */
export type OffsetLookup = (timestamp: number) => number;

/** A point's instant and the station offset its localTime implies. */
export interface OffsetEntry {
    t: number;
    off: number;
}

/** Parses points into offset entries sorted by time; unparseable localTimes are skipped. */
export const offsetEntriesOf = (
    points: ReadonlyArray<{ timestamp: number; localTime: string }>
): OffsetEntry[] => {
    const entries: OffsetEntry[] = [];
    for (const p of points) {
        const off = offsetFromLocalTime(p.localTime, p.timestamp);
        if (off !== null) {
            entries.push({ t: p.timestamp, off });
        }
    }
    return entries.sort((a, b) => a.t - b.t);
};

/**
 * Lookup over entries already sorted by time: the offset of the nearest
 * entry, ties to the earlier one; with no entries, `fallbackSeconds`.
 */
export const lookupFromSortedEntries = (
    entries: readonly OffsetEntry[],
    fallbackSeconds: number
): OffsetLookup => {
    if (entries.length === 0) {
        return () => fallbackSeconds;
    }
    return (timestamp: number) => {
        // First index with t >= timestamp.
        let lo = 0;
        let hi = entries.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (entries[mid].t < timestamp) {
                lo = mid + 1;
            } else {
                hi = mid;
            }
        }
        if (lo === 0) {
            return entries[0].off;
        }
        if (lo === entries.length) {
            return entries[lo - 1].off;
        }
        const before = entries[lo - 1];
        const after = entries[lo];
        return timestamp - before.t <= after.t - timestamp ? before.off : after.off;
    };
};

/**
 * Builds a lookup returning the offset of the data point nearest in time, so
 * labels follow the station's DST changes. Ties pick the earlier point;
 * points with unparseable localTime are skipped; with none, `fallbackSeconds`.
 */
export const buildOffsetLookup = (
    points: ReadonlyArray<{ timestamp: number; localTime: string }>,
    fallbackSeconds: number
): OffsetLookup => lookupFromSortedEntries(offsetEntriesOf(points), fallbackSeconds);
