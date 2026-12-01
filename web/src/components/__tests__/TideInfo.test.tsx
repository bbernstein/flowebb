import React from 'react';
import { act, render, screen } from '@testing-library/react';
import TideInfo from '../TideInfo';

/* eslint-disable @typescript-eslint/no-explicit-any */
const mockFetchTideData = jest.fn();
let mockTideData: any = null;
let mockLoading = false;
let mockError: string | null = null;

const mockChartProps: any[] = [];
jest.mock('@/components/TideChart', () => ({
    __esModule: true,
    default: (props: any) => {
        mockChartProps.push(props);
        return null;
    },
}));

jest.mock('@/context/TideContext', () => ({
    useTideContext: () => ({
        tideData: mockTideData,
        loading: mockLoading,
        error: mockError,
        fetchTideData: mockFetchTideData,
    }),
}));

const ts = (iso: string) => new Date(iso).getTime();

// Predictions every 6 minutes, with localTime derived from the chosen offset
// so the fixtures carry correct station wall clocks.
function buildPredictions(fromIso: string, toIso: string, offsetFor: (t: number) => number) {
    const out = [];
    for (let t = ts(fromIso); t <= ts(toIso); t += 6 * 60 * 1000) {
        const wall = new Date(t + offsetFor(t) * 1000).toISOString().slice(0, 19);
        out.push({ timestamp: t, localTime: wall, height: 5 });
    }
    return out;
}

const makeTideData = (overrides: object) => ({
    timestamp: 0,
    localTime: '',
    waterLevel: 5,
    predictedLevel: 5,
    nearestStation: '8443970',
    location: 'Boston',
    stationDistance: 0,
    tideType: 'RISING',
    calculationMethod: 'NOAA',
    predictions: [],
    extremes: [],
    timeZoneOffsetSeconds: -18000,
    ...overrides,
});

describe('TideInfo', () => {
    beforeEach(() => {
        mockFetchTideData.mockClear();
        mockLoading = false;
        mockError = null;
        mockTideData = null;
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    describe('refresh window', () => {
        it('uses the offset from the data, not the fallback', () => {
            const d = new Date('2027-03-15T16:00:00Z');
            d.setMinutes(0, 0, 0);
            while (d.getHours() % 6 !== 0) d.setTime(d.getTime() + 3600e3);
            jest.useFakeTimers().setSystemTime(d.getTime() - 30_000);

            mockTideData = makeTideData({
                timeZoneOffsetSeconds: 36000,
                predictions: buildPredictions('2027-03-15T15:00:00Z', '2027-03-15T23:00:00Z', () => -14400),
            });
            render(<TideInfo stationId="8443970" timeZoneOffsetSeconds={36000} />);
            act(() => {
                jest.advanceTimersByTime(60_000);
            });
            expect(mockFetchTideData).toHaveBeenLastCalledWith(
                '8443970',
                '2027-03-14T12:00:00',
                '2027-03-16T12:00:00'
            );
        });
    });

    describe('six-hour refresh timer', () => {
        const nearBoundary = () => {
            const d = new Date('2027-03-15T16:00:00Z');
            d.setMinutes(0, 0, 0);
            while (d.getHours() % 6 !== 0) d.setTime(d.getTime() + 3600e3);
            return d.getTime() - 30_000;
        };
        const minuteTimers = (spy: jest.SpyInstance) =>
            spy.mock.calls.filter(([, delay]) => delay === 60_000).length;

        it('keeps one interval across data updates', () => {
            jest.useFakeTimers();
            const setSpy = jest.spyOn(global, 'setInterval');
            const clearSpy = jest.spyOn(global, 'clearInterval');
            try {
                mockTideData = makeTideData({});
                const { rerender, unmount } = render(
                    <TideInfo stationId="8443970" timeZoneOffsetSeconds={-18000} />
                );
                expect(minuteTimers(setSpy)).toBe(1);
                const cleared = clearSpy.mock.calls.length;

                mockTideData = makeTideData({ waterLevel: 6 });
                rerender(<TideInfo stationId="8443970" timeZoneOffsetSeconds={-18000} />);
                mockTideData = makeTideData({ waterLevel: 7 });
                rerender(<TideInfo stationId="8443970" timeZoneOffsetSeconds={-18000} />);
                expect(minuteTimers(setSpy)).toBe(1);
                expect(clearSpy.mock.calls.length).toBe(cleared);

                unmount();
                expect(clearSpy.mock.calls.length).toBe(cleared + 1);
            } finally {
                setSpy.mockRestore();
                clearSpy.mockRestore();
            }
        });

        it('refreshes with the latest data after an update', () => {
            jest.useFakeTimers().setSystemTime(nearBoundary());
            mockTideData = makeTideData({ timeZoneOffsetSeconds: -18000 });
            const { rerender } = render(<TideInfo stationId="8443970" timeZoneOffsetSeconds={36000} />);

            mockTideData = makeTideData({
                timeZoneOffsetSeconds: 36000,
                predictions: buildPredictions('2027-03-15T15:00:00Z', '2027-03-15T23:00:00Z', () => -14400),
            });
            rerender(<TideInfo stationId="8443970" timeZoneOffsetSeconds={36000} />);
            act(() => {
                jest.advanceTimersByTime(60_000);
            });
            expect(mockFetchTideData).toHaveBeenLastCalledWith(
                '8443970',
                '2027-03-14T12:00:00',
                '2027-03-16T12:00:00'
            );
        });

        it('stops refreshing a station once the context holds another station', () => {
            jest.useFakeTimers().setSystemTime(nearBoundary());
            mockTideData = makeTideData({});
            const { rerender } = render(<TideInfo stationId="8443970" timeZoneOffsetSeconds={-18000} />);
            mockTideData = makeTideData({ nearestStation: 'OTHER' });
            rerender(<TideInfo stationId="8443970" timeZoneOffsetSeconds={-18000} />);
            mockFetchTideData.mockClear();
            act(() => {
                jest.advanceTimersByTime(60_000);
            });
            expect(mockFetchTideData).not.toHaveBeenCalled();
        });
    });

    it('keeps the card rendered while a refresh is loading', () => {
        mockLoading = true;
        mockTideData = makeTideData({});
        render(<TideInfo stationId="8443970" timeZoneOffsetSeconds={-18000} />);
        expect(screen.getByText('Current Tide Status')).toBeInTheDocument();
        expect(screen.queryByRole('progressbar')).toBeNull();
    });

    describe('data for another station (previous selection still in context)', () => {
        beforeEach(() => {
            mockTideData = makeTideData({ nearestStation: 'A' });
        });

        it('shows the spinner, not the previous station\'s card', () => {
            mockLoading = true;
            render(<TideInfo stationId="B" timeZoneOffsetSeconds={-18000} />);
            expect(screen.getByRole('progressbar')).toBeInTheDocument();
            expect(screen.queryByText('Current Tide Status')).toBeNull();
        });

        it('shows the error when the new station\'s request failed', () => {
            mockError = 'Network error';
            render(<TideInfo stationId="B" timeZoneOffsetSeconds={-18000} />);
            expect(screen.getByText('Network error')).toBeInTheDocument();
            expect(screen.queryByText('Current Tide Status')).toBeNull();
        });

        it('does not refresh the previous station at a six-hour boundary', () => {
            const d = new Date('2027-03-15T16:00:00Z');
            d.setMinutes(0, 0, 0);
            while (d.getHours() % 6 !== 0) d.setTime(d.getTime() + 3600e3);
            jest.useFakeTimers().setSystemTime(d.getTime() - 30_000);

            render(<TideInfo stationId="B" timeZoneOffsetSeconds={-18000} />);
            act(() => {
                jest.advanceTimersByTime(60_000);
            });
            expect(mockFetchTideData).not.toHaveBeenCalledWith('A', expect.anything(), expect.anything());
        });
    });

    it('passes latitude to TideChart', () => {
        mockChartProps.length = 0;
        mockTideData = makeTideData({});
        const { rerender } = render(
            <TideInfo stationId="8443970" timeZoneOffsetSeconds={-18000} latitude={-14.3} />,
        );
        expect(mockChartProps.at(-1)).toEqual({ latitude: -14.3 });
        rerender(<TideInfo stationId="8443970" timeZoneOffsetSeconds={-18000} />);
        expect(mockChartProps.at(-1)).toEqual({ latitude: undefined });
    });

    it('shows the spinner before the first data', () => {
        mockLoading = true;
        mockTideData = null;
        render(<TideInfo stationId="8443970" timeZoneOffsetSeconds={-18000} />);
        expect(screen.getByRole('progressbar')).toBeInTheDocument();
    });
});
