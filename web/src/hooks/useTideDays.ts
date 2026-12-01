'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useApolloClient } from '@apollo/client';
import { TIDE_QUERY, TideData } from '@/context/TideContext';
import { buildOffsetLookup, OffsetLookup } from '@/utils/dateTime';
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
    allHeights(): number[];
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
    const statusRef = useRef(new Map<string, DayStatus>());
    const errorAtRef = useRef(new Map<string, number>());
    const stationRef = useRef<string | null>(stationId);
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
        daysRef.current.clear();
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
            daysRef.current.set(key, mergeDay(daysRef.current.get(key), day));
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
    // Stable identity; rebuilds its lookup lazily when the cache has changed.
    const offsetAt = useCallback<OffsetLookup>((t) => {
        if (lookupRef.current.dataVersion !== dataVersionRef.current) {
            const points: Array<{ timestamp: number; localTime: string }> = [];
            for (const day of daysRef.current.values()) {
                points.push(...day.predictions, ...day.extremes);
            }
            lookupRef.current = {
                dataVersion: dataVersionRef.current,
                lookup: buildOffsetLookup(points, seedOffsetRef.current),
            };
        }
        return lookupRef.current.lookup(t);
    }, []);

    const ensureRange = useCallback(
        (startTime: number, endTime: number) => {
            const station = stationRef.current;
            if (!station) return;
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
                            if (stationRef.current !== station) return;
                            const tides = res.data?.tides;
                            mergeInto(splitByDay(tides?.predictions ?? [], tides?.extremes ?? []));
                            for (const key of chunkKeys) statusRef.current.set(key, 'loaded');
                            bump();
                        },
                        () => {
                            if (stationRef.current !== station) return;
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

    const allHeights = useCallback((): number[] => {
        const heights: number[] = [];
        for (const day of daysRef.current.values()) {
            for (const p of day.predictions) heights.push(p.height);
        }
        return heights;
    }, []);

    return {
        version,
        status: statusRef.current,
        offsetAt,
        ensureRange,
        pointsBetween,
        allHeights,
    };
}
