import React from 'react';
import { act, render } from '@testing-library/react';
import TideChart from '../TideChart';

/* eslint-disable @typescript-eslint/no-explicit-any */
let capturedOptions: any = null;
const mockFetchTideData = jest.fn();
let mockTideData: any = null;

jest.mock('highcharts-react-official', () => ({
    __esModule: true,
    default: (props: { options: unknown }) => {
        capturedOptions = props.options;
        return null;
    },
}));

jest.mock('@/context/TideContext', () => ({
    useTideContext: () => ({ tideData: mockTideData, fetchTideData: mockFetchTideData }),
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

const springForward = ts('2027-03-14T07:00:00Z');
const springOffset = (t: number) => (t < springForward ? -18000 : -14400);

const label = (value: number) => capturedOptions.xAxis.labels.formatter.call({ value });

describe('TideChart station offset per point', () => {
    beforeEach(() => {
        capturedOptions = null;
        mockFetchTideData.mockClear();
        jest.spyOn(console, 'log').mockImplementation(() => {});
        mockTideData = makeTideData({
            predictions: buildPredictions('2027-03-14T06:00:00Z', '2027-03-14T08:00:00Z', springOffset),
            extremes: [
                { type: 'HIGH', timestamp: ts('2027-03-14T07:30:00Z'), localTime: '2027-03-14T03:30:00', height: 9 },
            ],
        });
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('axis labels switch from EST to EDT with no 02:xx', () => {
        render(<TideChart />);
        const labels = mockTideData.predictions.map((p: { timestamp: number }) => label(p.timestamp));
        expect(label(ts('2027-03-14T06:54:00Z'))).toBe('01:54 AM');
        expect(label(ts('2027-03-14T07:00:00Z'))).toBe('03:00 AM');
        labels.forEach((l: string) => expect(l).not.toMatch(/^02:/));
    });

    it('extreme tooltip uses the post-change offset', () => {
        render(<TideChart />);
        const html = capturedOptions.tooltip.formatter.call({ x: ts('2027-03-14T07:30:00Z'), y: 9 });
        expect(html).toContain('03:30 AM');
        expect(html).toContain('HIGH Tide');
    });

    it('curve tooltip uses the post-change offset', () => {
        render(<TideChart />);
        const html = capturedOptions.tooltip.formatter.call({ x: ts('2027-03-14T07:12:00Z'), y: 5 });
        expect(html).toContain('03:12 AM');
    });

    it('fall-back day keeps the repeated 01:xx hour in order', () => {
        const fallBack = ts('2027-11-07T06:00:00Z');
        mockTideData = makeTideData({
            timeZoneOffsetSeconds: -14400,
            predictions: [
                { timestamp: ts('2027-11-07T05:54:00Z'), localTime: '2027-11-07T01:54:00', height: 5 },
                { timestamp: fallBack, localTime: '2027-11-07T01:00:00', height: 5 },
            ],
        });
        render(<TideChart />);
        expect(label(ts('2027-11-07T05:54:00Z'))).toBe('01:54 AM');
        expect(label(fallBack)).toBe('01:00 AM');
    });

    describe('refresh window', () => {
        afterEach(() => {
            jest.useRealTimers();
        });

        it('uses the offset from the data, not the fallback', () => {
            const d = new Date('2027-03-15T16:00:00Z');
            d.setMinutes(0, 0, 0);
            while (d.getHours() % 6 !== 0) d.setTime(d.getTime() + 3600e3);
            jest.useFakeTimers().setSystemTime(d.getTime() - 30_000);

            mockTideData = makeTideData({
                timeZoneOffsetSeconds: 36000,
                predictions: buildPredictions('2027-03-15T15:00:00Z', '2027-03-15T23:00:00Z', () => -14400),
            });
            render(<TideChart />);
            act(() => {
                jest.advanceTimersByTime(60_000);
            });
            expect(mockFetchTideData).toHaveBeenCalledWith(
                '8443970',
                '2027-03-14T12:00:00',
                '2027-03-16T12:00:00'
            );
        });
    });
});
