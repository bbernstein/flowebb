import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { ApolloClient, ApolloProvider } from '@apollo/client';
import { RETRY_DELAY_MS, useTideDays } from '../useTideDays';
import { TideData } from '@/context/TideContext';
import { offsetEntriesOf } from '@/utils/dateTime';

// Counts how many points the hook parses for its offset lookup.
jest.mock('@/utils/dateTime', () => {
    const actual = jest.requireActual('@/utils/dateTime');
    return { ...actual, offsetEntriesOf: jest.fn(actual.offsetEntriesOf) };
});
const parsedPoints = () =>
    (offsetEntriesOf as jest.Mock).mock.calls.reduce((n, [pts]) => n + pts.length, 0);

const ts = (iso: string) => new Date(iso).getTime();
const DAY = 86400000;
const NOW = ts('2027-06-10T12:00:00Z');

const wall = (t: number) => new Date(t).toISOString().slice(0, 19);

// Station at UTC offset 0 so wall clock equals UTC.
const point = (t: number) => ({ timestamp: t, localTime: wall(t), height: 3 });

const makeSeed = (fromMs: number, toMs: number): TideData => {
    const predictions = [];
    for (let t = fromMs; t <= toMs; t += 3600000) predictions.push(point(t));
    return {
        timestamp: 0,
        localTime: '',
        waterLevel: 5,
        predictedLevel: 5,
        nearestStation: 'A',
        location: 'X',
        stationDistance: 0,
        tideType: 'RISING',
        calculationMethod: 'NOAA',
        predictions,
        extremes: [],
        timeZoneOffsetSeconds: 0,
    };
};

// Builds a response with hourly points for the requested wall-clock range.
const responseFor = (vars: { startDateTime: string; endDateTime: string }) => {
    const from = ts(vars.startDateTime + 'Z');
    const to = ts(vars.endDateTime + 'Z');
    const predictions = [];
    for (let t = from; t < to; t += 3600000) predictions.push(point(t));
    return { data: { tides: { ...makeSeed(0, 0), predictions, extremes: [] } } };
};

describe('useTideDays', () => {
    let query: jest.Mock;
    let wrapper: React.FC<{ children: React.ReactNode }>;

    beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(NOW);
        (offsetEntriesOf as jest.Mock).mockClear();
        query = jest.fn((opts) => Promise.resolve(responseFor(opts.variables)));
        const client = { query } as unknown as ApolloClient<unknown>;
        wrapper = ({ children }) => <ApolloProvider client={client}>{children}</ApolloProvider>;
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    const flush = () => act(async () => {});

    it('seeds from context data without fetching', () => {
        const seed = makeSeed(ts('2027-06-09T12:00:00Z'), ts('2027-06-11T12:00:00Z'));
        const { result } = renderHook(() => useTideDays('A', seed), { wrapper });
        expect(result.current.status.get('2027-06-10')).toBe('loaded');
        expect(result.current.status.has('2027-06-09')).toBe(false);
        expect(result.current.status.has('2027-06-11')).toBe(false);
        expect(result.current.pointsBetween(ts('2027-06-09T00:00:00Z'), ts('2027-06-12T00:00:00Z')).predictions.length)
            .toBe(49);
        expect(result.current.heightExtent()).toEqual({ min: 3, max: 3 });
        expect(query).not.toHaveBeenCalled();
    });

    it('ignores a seed from a different station', () => {
        const seed = makeSeed(ts('2027-06-09T12:00:00Z'), ts('2027-06-11T12:00:00Z'));
        const { result } = renderHook(() => useTideDays('B', seed), { wrapper });
        expect(result.current.status.size).toBe(0);
        expect(result.current.heightExtent()).toBeNull();
        expect(result.current.offsetAt(NOW)).toBe(0);
    });

    it('ensureRange fetches only missing days in <=7-day chunks', async () => {
        const { result } = renderHook(() => useTideDays('A', null), { wrapper });
        act(() => result.current.ensureRange(NOW, NOW + 10 * DAY));
        await flush();
        expect(query).toHaveBeenCalledTimes(2);
        expect(query.mock.calls[0][0].variables).toEqual({
            stationId: 'A',
            startDateTime: '2027-06-10T00:00:00',
            endDateTime: '2027-06-17T00:00:00',
        });
        expect(query.mock.calls[0][0].fetchPolicy).toBe('no-cache');
    });

    it('does not refetch days that are loading or loaded', async () => {
        const { result } = renderHook(() => useTideDays('A', null), { wrapper });
        act(() => {
            result.current.ensureRange(NOW, NOW + 2 * DAY);
            result.current.ensureRange(NOW, NOW + 2 * DAY);
        });
        expect(query).toHaveBeenCalledTimes(1);
        await flush();
        act(() => result.current.ensureRange(NOW, NOW + 2 * DAY));
        expect(query).toHaveBeenCalledTimes(1);
    });

    it('marks fetched days loaded and exposes their points via pointsBetween', async () => {
        const { result } = renderHook(() => useTideDays('A', null), { wrapper });
        const before = result.current.version;
        act(() => result.current.ensureRange(NOW, NOW + DAY));
        expect(result.current.status.get('2027-06-10')).toBe('loading');
        await flush();
        expect(result.current.status.get('2027-06-10')).toBe('loaded');
        expect(result.current.version).toBeGreaterThan(before);
        const pts = result.current.pointsBetween(NOW, NOW + 3 * 3600000);
        expect(pts.predictions.map((p) => p.timestamp)).toEqual([
            NOW,
            NOW + 3600000,
            NOW + 2 * 3600000,
            NOW + 3 * 3600000,
        ]);
        expect(result.current.offsetAt(NOW)).toBe(0);
    });

    it('keeps offsetAt and ensureRange identities stable after a fetch', async () => {
        const { result } = renderHook(() => useTideDays('A', null), { wrapper });
        const { offsetAt, ensureRange, pointsBetween, heightExtent } = result.current;
        act(() => result.current.ensureRange(NOW, NOW + DAY));
        await flush();
        expect(result.current.status.get('2027-06-10')).toBe('loaded');
        expect(result.current.offsetAt).toBe(offsetAt);
        expect(result.current.ensureRange).toBe(ensureRange);
        expect(result.current.pointsBetween).toBe(pointsBetween);
        expect(result.current.heightExtent).toBe(heightExtent);
    });

    it('offsetAt reflects merged data without waiting for a render', async () => {
        const { result } = renderHook(() => useTideDays('A', null), { wrapper });
        // Station at -5h: localTime is 5h behind the instant.
        const t = NOW;
        query.mockResolvedValueOnce({
            data: {
                tides: {
                    ...makeSeed(0, 0),
                    predictions: [{ timestamp: t, localTime: wall(t - 5 * 3600000), height: 1 }],
                    extremes: [],
                },
            },
        });
        const { offsetAt } = result.current;
        expect(offsetAt(t)).toBe(0);
        await act(async () => {
            result.current.ensureRange(NOW, NOW);
        });
        expect(offsetAt(t)).toBe(-18000);
    });

    it('heightExtent spans every cached prediction and grows as days merge', async () => {
        const seed = makeSeed(ts('2027-06-09T12:00:00Z'), ts('2027-06-11T12:00:00Z'));
        seed.predictions[3] = { ...seed.predictions[3], height: -1.5 };
        seed.predictions[40] = { ...seed.predictions[40], height: 7.25 };
        const { result, rerender } = renderHook(({ id }) => useTideDays(id, seed), {
            wrapper,
            initialProps: { id: 'A' },
        });
        expect(result.current.heightExtent()).toEqual({ min: -1.5, max: 7.25 });

        query.mockResolvedValueOnce({
            data: {
                tides: {
                    ...makeSeed(0, 0),
                    predictions: [
                        { timestamp: NOW + 5 * DAY, localTime: wall(NOW + 5 * DAY), height: 9 },
                        { timestamp: NOW + 5 * DAY + 3600000, localTime: wall(NOW + 5 * DAY + 3600000), height: -3 },
                    ],
                    extremes: [],
                },
            },
        });
        await act(async () => {
            result.current.ensureRange(NOW + 5 * DAY, NOW + 5 * DAY);
        });
        expect(result.current.heightExtent()).toEqual({ min: -3, max: 9 });

        rerender({ id: 'B' });
        expect(result.current.heightExtent()).toBeNull();
    });

    it('parses each merged point once for offsetAt, not the whole cache per change', async () => {
        const seed = makeSeed(ts('2027-06-09T12:00:00Z'), ts('2027-06-11T12:00:00Z'));
        const { result } = renderHook(() => useTideDays('A', seed), { wrapper });
        result.current.offsetAt(NOW);
        expect(parsedPoints()).toBe(49);

        // Two disjoint days (48 hourly points) arrive; only they are parsed.
        act(() => result.current.ensureRange(NOW + 5 * DAY, NOW + 6 * DAY));
        await flush();
        expect(result.current.offsetAt(NOW + 5 * DAY)).toBe(0);
        expect(parsedPoints()).toBe(49 + 48);
    });

    it('offsetAt follows each day\'s own offset when days arrive out of order', async () => {
        // Day 06-20 at -4h and day 06-12 at -5h, fetched later day first.
        const dayPoints = (key: string, offH: number) => {
            const out = [];
            const wall0 = ts(`${key}T00:00:00Z`);
            for (let h = 0; h < 24; h++) {
                const w = wall0 + h * 3600000;
                out.push({ timestamp: w - offH * 3600000, localTime: wall(w), height: 1 });
            }
            return out;
        };
        query.mockImplementation((opts) => {
            const key = opts.variables.startDateTime.slice(0, 10);
            const predictions = key === '2027-06-20' ? dayPoints(key, -4) : dayPoints(key, -5);
            return Promise.resolve({ data: { tides: { ...makeSeed(0, 0), predictions, extremes: [] } } });
        });
        const { result } = renderHook(() => useTideDays('A', null), { wrapper });
        await act(async () => {
            result.current.ensureRange(ts('2027-06-20T12:00:00Z'), ts('2027-06-20T12:00:00Z'));
        });
        await act(async () => {
            result.current.ensureRange(ts('2027-06-12T12:00:00Z'), ts('2027-06-12T12:00:00Z'));
        });
        expect(result.current.offsetAt(ts('2027-06-12T15:00:00Z'))).toBe(-18000);
        expect(result.current.offsetAt(ts('2027-06-20T15:00:00Z'))).toBe(-14400);
        expect(result.current.offsetAt(ts('2027-06-01T00:00:00Z'))).toBe(-18000);
        expect(result.current.offsetAt(ts('2027-07-01T00:00:00Z'))).toBe(-14400);
    });

    it('does not retry an errored day before RETRY_DELAY_MS', async () => {
        query.mockRejectedValue(new Error('boom'));
        const { result } = renderHook(() => useTideDays('A', null), { wrapper });
        act(() => result.current.ensureRange(NOW, NOW));
        await flush();
        expect(result.current.status.get('2027-06-10')).toBe('error');
        expect(query).toHaveBeenCalledTimes(1);

        jest.setSystemTime(NOW + 5000);
        act(() => result.current.ensureRange(NOW, NOW));
        expect(query).toHaveBeenCalledTimes(1);

        jest.setSystemTime(NOW + RETRY_DELAY_MS + 1000);
        act(() => result.current.ensureRange(NOW, NOW));
        await flush();
        expect(query).toHaveBeenCalledTimes(2);
    });

    it('station change clears days', async () => {
        const { result, rerender } = renderHook(({ id }) => useTideDays(id, null), {
            wrapper,
            initialProps: { id: 'A' },
        });
        act(() => result.current.ensureRange(NOW, NOW + DAY));
        await flush();
        expect(result.current.pointsBetween(NOW, NOW + DAY).predictions.length).toBeGreaterThan(0);
        const v = result.current.version;
        rerender({ id: 'B' });
        expect(result.current.pointsBetween(NOW, NOW + DAY).predictions).toEqual([]);
        expect(result.current.status.size).toBe(0);
        expect(result.current.version).toBeGreaterThan(v);
    });

    it('ignores a response that arrives after a station change', async () => {
        let resolve: (v: unknown) => void = () => {};
        query.mockReturnValueOnce(new Promise((r) => (resolve = r)));
        const { result, rerender } = renderHook(({ id }) => useTideDays(id, null), {
            wrapper,
            initialProps: { id: 'A' },
        });
        act(() => result.current.ensureRange(NOW, NOW));
        rerender({ id: 'B' });
        await act(async () => {
            resolve(responseFor({ startDateTime: '2027-06-10T00:00:00', endDateTime: '2027-06-11T00:00:00' }));
        });
        expect(result.current.status.size).toBe(0);
        expect(result.current.pointsBetween(NOW, NOW + DAY).predictions).toEqual([]);
    });

    it('ignores a first-visit response after switching A -> B -> A', async () => {
        let rejectFirst: (e: unknown) => void = () => {};
        query.mockReturnValueOnce(new Promise((_, rej) => (rejectFirst = rej)));
        const { result, rerender } = renderHook(({ id }) => useTideDays(id, null), {
            wrapper,
            initialProps: { id: 'A' },
        });
        act(() => result.current.ensureRange(NOW, NOW));
        rerender({ id: 'B' });
        rerender({ id: 'A' });
        // The second visit to A fetches the same day and succeeds.
        act(() => result.current.ensureRange(NOW, NOW));
        await flush();
        const key = '2027-06-10';
        expect(result.current.status.get(key)).toBe('loaded');
        const before = result.current.pointsBetween(NOW - DAY, NOW + DAY);
        expect(before.predictions.length).toBeGreaterThan(0);

        // Then the first visit's request fails.
        await act(async () => {
            rejectFirst(new Error('stale'));
        });
        expect(result.current.status.get(key)).toBe('loaded');
        expect(result.current.pointsBetween(NOW - DAY, NOW + DAY)).toEqual(before);
    });

    it('ignores a first-visit success after switching A -> B -> A', async () => {
        let resolveFirst: (v: unknown) => void = () => {};
        query.mockReturnValueOnce(new Promise((r) => (resolveFirst = r)));
        query.mockReturnValueOnce(Promise.reject(new Error('down')));
        const { result, rerender } = renderHook(({ id }) => useTideDays(id, null), {
            wrapper,
            initialProps: { id: 'A' },
        });
        act(() => result.current.ensureRange(NOW, NOW));
        rerender({ id: 'B' });
        rerender({ id: 'A' });
        act(() => result.current.ensureRange(NOW, NOW));
        await flush();
        expect(result.current.status.get('2027-06-10')).toBe('error');

        await act(async () => {
            resolveFirst(responseFor({ startDateTime: '2027-06-10T00:00:00', endDateTime: '2027-06-11T00:00:00' }));
        });
        expect(result.current.status.get('2027-06-10')).toBe('error');
        expect(result.current.pointsBetween(NOW - DAY, NOW + DAY).predictions).toEqual([]);
    });

    it('does not update state after unmount', async () => {
        const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
        let resolve: (v: unknown) => void = () => {};
        query.mockReturnValueOnce(new Promise((r) => (resolve = r)));
        const { result, unmount } = renderHook(() => useTideDays('A', null), { wrapper });
        act(() => result.current.ensureRange(NOW, NOW));
        unmount();
        await act(async () => {
            resolve(responseFor({ startDateTime: '2027-06-10T00:00:00', endDateTime: '2027-06-11T00:00:00' }));
        });
        expect(spy).not.toHaveBeenCalled();
        spy.mockRestore();
    });

    it('does nothing without a station', () => {
        const { result } = renderHook(() => useTideDays(null, null), { wrapper });
        act(() => result.current.ensureRange(NOW, NOW + DAY));
        expect(query).not.toHaveBeenCalled();
    });
});
