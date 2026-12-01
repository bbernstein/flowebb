'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useApolloClient } from '@apollo/client';
import { TIDE_QUERY, TideData } from '@/context/TideContext';
import {
    lookupFromSortedEntries,
    OffsetEntry,
    OffsetLookup,
    offsetEntriesOf,
} from '@/utils/dateTime';
import {
    DayData,
    DayStatus,
    addDays,
    chunkRequest,
    completeSeedDays,
    dayKeyAt,
    dayKeysBetween,
    mergeDay,
    planChunks,
    splitByDay,
} from '@/utils/tideDays';

export const RETRY_DELAY_MS = 10_000;

export interface HeightExtent {
    min: number;
    max: number;
}

/** Derived per day when it is merged, so a change never rescans the whole cache. */
interface DayMeta {
    /** Offset entries for the day's points, sorted by time. */
    entries: OffsetEntry[];
    /** Prediction height range, or null for a day with no predictions. */
    extent: HeightExtent | null;
}

const metaOf = (day: DayData): DayMeta => {
    let min = Infinity;
    let max = -Infinity;
    for (const p of day.predictions) {
        if (p.height < min) min = p.height;
        if (p.height > max) max = p.height;
    }
    return {
        entries: offsetEntriesOf([...day.predictions, ...day.extremes]),
        extent: day.predictions.length > 0 ? { min, max } : null,
    };
};

export interface TideDays {
    /** Increments whenever days or status change. */
    version: number;
    /** Live map mutated in place; key re-renders on `version`, not on its identity. */
    status: ReadonlyMap<string, DayStatus>;
    /** Stable identity; always reflects the current cache. */
    offsetAt: OffsetLookup;
    ensureRange(startTime: number, endTime: number): void;
    /** Merged, sorted points within [startTime, endTime]. */
    pointsBetween(startTime: number, endTime: number): DayData;
    /** Lowest and highest cached prediction height, or null when there are none. */
    heightExtent(): HeightExtent | null;
}

/**
 * Per-station-day cache of tide predictions and extremes for the chart.
 * The cache lives in refs; `version` state triggers re-renders.
 */
export function useTideDays(stationId: string | null, rawSeed: TideData | null): TideDays {
    // A seed for another station (e.g. stale context data) is ignored.
    const seed = rawSeed && rawSeed.nearestStation === stationId ? rawSeed : null;
    const client = useApolloClient();
    const [version, setVersion] = useState(0);

    const daysRef = useRef(new Map<string, DayData>());
    const metaRef = useRef(new Map<string, DayMeta>());
    const statusRef = useRef(new Map<string, DayStatus>());
    const errorAtRef = useRef(new Map<string, number>());
    const stationRef = useRef<string | null>(stationId);
    /**
     * Bumped on every station reset. A request completes only into the cache
     * generation that issued it, so after A -> B -> A a response from the
     * first visit to A cannot land in the second.
     */
    const generationRef = useRef(0);
    const mountedRef = useRef(true);
    const seedOffsetRef = useRef(0);
    const dataVersionRef = useRef(0);
    const lookupRef = useRef<{ dataVersion: number; lookup: OffsetLookup }>({
        dataVersion: -1,
        lookup: () => 0,
    });

    // Reset synchronously so no render sees another station's data.
    if (stationRef.current !== stationId) {
        stationRef.current = stationId;
        generationRef.current++;
        daysRef.current.clear();
        metaRef.current.clear();
        statusRef.current.clear();
        errorAtRef.current.clear();
        dataVersionRef.current++;
        setVersion((v) => v + 1);
    }

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    const bump = useCallback(() => {
        if (mountedRef.current) setVersion((v) => v + 1);
    }, []);

    const mergeInto = useCallback((split: Map<string, DayData>) => {
        dataVersionRef.current++;
        for (const [key, day] of split) {
            const merged = mergeDay(daysRef.current.get(key), day);
            daysRef.current.set(key, merged);
            metaRef.current.set(key, metaOf(merged));
        }
    }, []);

    useEffect(() => {
        if (!seed) return;
        const split = splitByDay(seed.predictions ?? [], seed.extremes ?? []);
        mergeInto(split);
        for (const key of completeSeedDays(split)) {
            statusRef.current.set(key, 'loaded');
            errorAtRef.current.delete(key);
        }
        bump();
    }, [seed, mergeInto, bump]);

    seedOffsetRef.current = seed?.timeZoneOffsetSeconds ?? 0;
    // Stable identity; rebuilds its lookup lazily when the cache has changed,
    // from the per-day entries in day order (days never overlap in time).
    const offsetAt = useCallback<OffsetLookup>((t) => {
        if (lookupRef.current.dataVersion !== dataVersionRef.current) {
            const entries: OffsetEntry[] = [];
            for (const key of [...metaRef.current.keys()].sort()) {
                for (const e of metaRef.current.get(key)!.entries) entries.push(e);
            }
            lookupRef.current = {
                dataVersion: dataVersionRef.current,
                lookup: lookupFromSortedEntries(entries, seedOffsetRef.current),
            };
        }
        return lookupRef.current.lookup(t);
    }, []);

    const ensureRange = useCallback(
        (startTime: number, endTime: number) => {
            const station = stationRef.current;
            if (!station) return;
            const generation = generationRef.current;
            const offset = offsetAt;
            const keys = dayKeysBetween(dayKeyAt(startTime, offset), dayKeyAt(endTime, offset));
            const now = Date.now();
            const missing = keys.filter((key) => {
                const s = statusRef.current.get(key);
                if (s === undefined) return true;
                return s === 'error' && now - (errorAtRef.current.get(key) ?? 0) > RETRY_DELAY_MS;
            });
            if (missing.length === 0) return;

            const chunks = planChunks(missing);
            for (const chunk of chunks) {
                const chunkKeys = dayKeysBetween(chunk.startKey, chunk.endKey);
                for (const key of chunkKeys) {
                    statusRef.current.set(key, 'loading');
                    errorAtRef.current.delete(key);
                }
                client
                    .query<{ tides: TideData }>({
                        query: TIDE_QUERY,
                        variables: { stationId: station, ...chunkRequest(chunk) },
                        fetchPolicy: 'no-cache',
                    })
                    .then(
                        (res) => {
                            if (generationRef.current !== generation) return;
                            const tides = res.data?.tides;
                            mergeInto(splitByDay(tides?.predictions ?? [], tides?.extremes ?? []));
                            for (const key of chunkKeys) statusRef.current.set(key, 'loaded');
                            bump();
                        },
                        () => {
                            if (generationRef.current !== generation) return;
                            const failedAt = Date.now();
                            for (const key of chunkKeys) {
                                statusRef.current.set(key, 'error');
                                errorAtRef.current.set(key, failedAt);
                            }
                            bump();
                        },
                    );
            }
            bump();
        },
        [client, mergeInto, bump, offsetAt],
    );

    const pointsBetween = useCallback(
        (startTime: number, endTime: number): DayData => {
            const offset = offsetAt;
            const first = addDays(dayKeyAt(startTime, offset), -1);
            const last = addDays(dayKeyAt(endTime, offset), 1);
            const predictions = [];
            const extremes = [];
            for (const key of dayKeysBetween(first, last)) {
                const day = daysRef.current.get(key);
                if (!day) continue;
                for (const p of day.predictions) {
                    if (p.timestamp >= startTime && p.timestamp <= endTime) predictions.push(p);
                }
                for (const e of day.extremes) {
                    if (e.timestamp >= startTime && e.timestamp <= endTime) extremes.push(e);
                }
            }
            predictions.sort((a, b) => a.timestamp - b.timestamp);
            extremes.sort((a, b) => a.timestamp - b.timestamp);
            return { predictions, extremes };
        },
        [offsetAt],
    );

    const heightExtent = useCallback((): HeightExtent | null => {
        let extent: HeightExtent | null = null;
        for (const { extent: day } of metaRef.current.values()) {
            if (!day) continue;
            extent = extent
                ? { min: Math.min(extent.min, day.min), max: Math.max(extent.max, day.max) }
                : { ...day };
        }
        return extent;
    }, []);

    return {
        version,
        status: statusRef.current,
        offsetAt,
        ensureRange,
        pointsBetween,
        heightExtent,
    };
}
