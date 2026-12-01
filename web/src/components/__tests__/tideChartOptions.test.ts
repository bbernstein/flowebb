/* eslint-disable @typescript-eslint/no-explicit-any */
import Highcharts from 'highcharts';
import { buildOffsetLookup } from '@/utils/dateTime';
import { stationMidnightOf } from '@/utils/tideDays';
import { MS_PER_HOUR, msToPx } from '@/utils/chartScale';
import {
    buildStripOptions,
    CHART_HEIGHT,
    CROSSHAIR_ID,
    formatDayLabel,
    installGapHoverGuard,
    isLoadedTime,
    LOADED_HOVER_MS,
    loadedTimes,
    NOW_LINE_ID,
    nowPlotLine,
    plotYFor,
    StripOptionsInput,
} from '../tideChartOptions';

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

const springForward = ts('2027-03-14T07:00:00Z');
const springOffset = (t: number) => (t < springForward ? -18000 : -14400);

function optionsFor(
    predictions: any[],
    extremes: any[],
    fallback: number,
    overrides: Partial<StripOptionsInput> = {},
): any {
    const times = [...predictions, ...extremes].map(p => p.timestamp);
    return buildStripOptions({
        data: { predictions, extremes },
        window: { startTime: Math.min(...times), endTime: Math.max(...times) },
        yRange: { min: 0, max: 10 },
        offsetAt: buildOffsetLookup([...predictions, ...extremes], fallback),
        now: Math.min(...times),
        dayStarts: [],
        isDragging: () => false,
        visibleRange: () => ({ left: 0, right: 1e9 }),
        ...overrides,
    });
}

describe('buildStripOptions station offset per point', () => {
    let options: any;
    let predictions: any[];
    const label = (value: number) => options.xAxis.labels.formatter.call({ value });

    beforeEach(() => {
        predictions = buildPredictions('2027-03-14T06:00:00Z', '2027-03-14T08:00:00Z', springOffset);
        const extremes = [
            { type: 'HIGH', timestamp: ts('2027-03-14T07:30:00Z'), localTime: '2027-03-14T03:30:00', height: 9 },
        ];
        options = optionsFor(predictions, extremes, -18000);
    });

    it('axis labels switch from EST to EDT with no 02:xx', () => {
        const labels = predictions.map((p: { timestamp: number }) => label(p.timestamp));
        expect(label(ts('2027-03-14T06:54:00Z'))).toBe('01:54 AM');
        expect(label(ts('2027-03-14T07:00:00Z'))).toBe('03:00 AM');
        labels.forEach((l: string) => expect(l).not.toMatch(/^02:/));
    });

    it('extreme tooltip uses the post-change offset', () => {
        const html = options.tooltip.formatter.call({ x: ts('2027-03-14T07:30:00Z'), y: 9 });
        expect(html).toContain('03:30 AM');
        expect(html).toContain('HIGH Tide');
    });

    it('curve tooltip uses the post-change offset', () => {
        const html = options.tooltip.formatter.call({ x: ts('2027-03-14T07:12:00Z'), y: 5 });
        expect(html).toContain('03:12 AM');
    });

    it('fall-back day keeps the repeated 01:xx hour in order', () => {
        const fallBack = ts('2027-11-07T06:00:00Z');
        const preds = [
            { timestamp: ts('2027-11-07T05:54:00Z'), localTime: '2027-11-07T01:54:00', height: 5 },
            { timestamp: fallBack, localTime: '2027-11-07T01:00:00', height: 5 },
        ];
        options = optionsFor(preds, [], -14400);
        expect(label(ts('2027-11-07T05:54:00Z'))).toBe('01:54 AM');
        expect(label(fallBack)).toBe('01:00 AM');
    });
});

describe('buildStripOptions structure', () => {
    const preds = buildPredictions('2027-03-14T06:00:00Z', '2027-03-14T08:00:00Z', springOffset);

    it('strip width is 15 px per hour of window', () => {
        const start = ts('2027-03-14T00:00:00Z');
        const options = optionsFor(preds, [], -18000, {
            window: { startTime: start, endTime: start + 48 * MS_PER_HOUR },
        });
        expect(options.chart.width).toBe(720);
        expect(options.chart.height).toBe(CHART_HEIGHT);
        expect(options.title.text).toBeUndefined();
    });

    it('inserts a null point where predictions are more than 1 hour apart', () => {
        const a = ts('2027-03-14T06:00:00Z');
        const b = a + 3 * MS_PER_HOUR;
        const sparse = [
            { timestamp: a, localTime: '2027-03-14T01:00:00', height: 1 },
            { timestamp: a + 6 * 60000, localTime: '2027-03-14T01:06:00', height: 2 },
            { timestamp: b, localTime: '2027-03-14T04:00:00', height: 3 },
        ];
        const options = optionsFor(sparse, [], -18000);
        const data = options.series[0].data;
        expect(data).toHaveLength(4);
        expect(data[2].y).toBeNull();
        expect(data[2].x).toBe((a + 6 * 60000 + b) / 2);
        expect(data.filter((d: any) => d.y === null)).toHaveLength(1);
        expect(options.series[0].connectNulls).toBe(false);
    });

    it('marks extremes with markers and ids', () => {
        const ex = [{ type: 'LOW', timestamp: preds[3].timestamp, localTime: preds[3].localTime, height: 0.5 }];
        const options = optionsFor(preds, ex, -18000);
        const pt = options.series[0].data.find((d: any) => d.id === `extreme-${ex[0].timestamp}`);
        expect(pt.marker.symbol).toBe('triangle-down');
        expect(pt.marker.fillColor).toBe('#C62828');
    });

    it('y-axis uses the fixed range and shared ticks with labels hidden', () => {
        const options = optionsFor(preds, [], -18000, { yRange: { min: 0, max: 10 } });
        expect(options.yAxis.min).toBe(0);
        expect(options.yAxis.max).toBe(10);
        expect(options.yAxis.tickPositions).toEqual([0, 2, 4, 6, 8, 10]);
        expect(options.yAxis.labels.enabled).toBe(false);
        expect(options.yAxis.title.text).toBeUndefined();
    });

    it('y-axis keeps the exact range when its ends are not on a tick', () => {
        // yTicks gives 0, 5, 10 here; the axis must still span -3..14 so the
        // overlay labels (placed by plotYFor) sit on the gridlines.
        const yRange = { min: -3, max: 14 };
        const options = optionsFor(preds, [], -18000, { yRange });
        // `+ 0` folds yTicks' -0 into 0.
        expect(options.yAxis.tickPositions.map((v: number) => v + 0)).toEqual([0, 5, 10]);
        expect(options.yAxis.startOnTick).toBe(false);
        expect(options.yAxis.endOnTick).toBe(false);

        const container = document.createElement('div');
        document.body.appendChild(container);
        const chart = Highcharts.chart(container, options);
        try {
            const axis = chart.yAxis[0];
            expect(axis.min).toBe(-3);
            expect(axis.max).toBe(14);
            for (const v of [0, 5, 10]) {
                expect(chart.plotTop + axis.toPixels(v, true)).toBeCloseTo(plotYFor(v, yRange));
            }
        } finally {
            chart.destroy();
            container.remove();
        }
    });

    it('has no legend', () => {
        expect(optionsFor(preds, [], -18000).legend.enabled).toBe(false);
    });

    it('adds a labeled plot line per day start and a Now line', () => {
        const offsetAt = () => -18000;
        const d1 = stationMidnightOf('2027-03-14', offsetAt);
        const options = optionsFor(preds, [], -18000, {
            offsetAt,
            now: d1 + 5 * MS_PER_HOUR,
            dayStarts: [d1],
        });
        const lines = options.xAxis.plotLines;
        const now = lines.find((l: any) => l.id === 'now-line');
        expect(now.value).toBe(d1 + 5 * MS_PER_HOUR);
        expect(now.color).toBe('#FF4444');
        expect(now.label.text).toBe('Now');
        const day = lines.find((l: any) => l.id === `day-${d1}`);
        expect(day.label.text).toBe('Sun Mar 14');
        expect(day.color).toBe('#BDBDBD');
        expect(day.label.verticalAlign).toBe('bottom');
        expect(formatDayLabel(d1, offsetAt)).toBe('Sun Mar 14');
    });

    it('nowPlotLine is the Now line the strip options draw', () => {
        const t = preds[0].timestamp;
        const line: any = nowPlotLine(t);
        expect(NOW_LINE_ID).toBe('now-line');
        expect(line.id).toBe(NOW_LINE_ID);
        expect(line.value).toBe(t);
        expect(line.zIndex).toBe(3);
        expect(line.width).toBe(2);
        const options = optionsFor(preds, [], -18000, { now: t });
        expect(options.xAxis.plotLines.find((l: any) => l.id === NOW_LINE_ID)).toEqual(line);
    });

    it('plotYFor maps max to the plot top and min to the plot bottom', () => {
        expect(plotYFor(10, { min: 0, max: 10 })).toBe(60);
        expect(plotYFor(0, { min: 0, max: 10 })).toBe(288);
    });

    it('no tooltip or crosshair while dragging', () => {
        let dragging = true;
        const options = optionsFor(preds, [], -18000, { isDragging: () => dragging });
        expect(options.tooltip.formatter.call({ x: preds[0].timestamp, y: 5 })).toBe(false);
        expect(options.tooltip.followTouchMove).toBe(false);

        const addPlotLine = jest.fn();
        const removePlotLine = jest.fn();
        const ctx = {
            x: preds[0].timestamp,
            series: { chart: { xAxis: [{ addPlotLine, removePlotLine }], get: jest.fn() } },
        };
        options.plotOptions.series.point.events.mouseOver.call(ctx);
        expect(addPlotLine).not.toHaveBeenCalled();

        dragging = false;
        options.plotOptions.series.point.events.mouseOver.call(ctx);
        expect(addPlotLine).toHaveBeenCalledTimes(1);
    });

    it('render event removes the custom crosshair', () => {
        const options = optionsFor(preds, [], -18000);
        const removePlotLine = jest.fn();
        options.chart.events.render.call({ xAxis: [{ removePlotLine }] });
        expect(removePlotLine).toHaveBeenCalledWith('custom-crosshair');
    });
});

describe('buildStripOptions tooltip positioner', () => {
    const preds = buildPredictions('2027-03-14T06:00:00Z', '2027-03-14T08:00:00Z', springOffset);
    const highAt = ts('2027-03-14T07:00:00Z');
    const extremes = [{ type: 'HIGH', timestamp: highAt, localTime: '2027-03-14T03:00:00', height: 9 }];
    const W = 80;
    const H = 40;
    const range = { left: 1000, right: 1300 };
    const position = (options: any, point: any, extremePoint?: any) =>
        options.tooltip.positioner.call(
            { chart: { plotLeft: 0, plotTop: 16, get: () => extremePoint } },
            W,
            H,
            point,
        );
    const at = (x: number, plotX: number, plotY = 100) => ({ x, plotX, plotY });
    const curveX = ts('2027-03-14T06:00:00Z');

    it('centers the label above the point when it fits', () => {
        const options = optionsFor(preds, [], -18000, { visibleRange: () => range });
        expect(position(options, at(curveX, 1150))).toEqual({ x: 1110, y: 66 });
    });

    it('keeps a curve label inside the visible left and right edges', () => {
        const options = optionsFor(preds, [], -18000, { visibleRange: () => range });
        expect(position(options, at(curveX, 1005)).x).toBe(1004);
        expect(position(options, at(curveX, 1295)).x).toBe(1300 - W - 4);
    });

    it('keeps an extreme label inside the visible left and right edges', () => {
        const options = optionsFor(preds, extremes, -18000, { visibleRange: () => range });
        expect(position(options, at(highAt, 1006), { plotX: 1002, plotY: 100 }).x).toBe(1004);
        expect(position(options, at(highAt, 1294), { plotX: 1298, plotY: 100 }).x).toBe(1300 - W - 4);
    });

    it('reads the visible range at hover time, not when the options were built', () => {
        let visible = range;
        const options = optionsFor(preds, [], -18000, { visibleRange: () => visible });
        visible = { left: 2000, right: 2300 };
        expect(position(options, at(curveX, 2005)).x).toBe(2004);
    });

    it('places the label below a point near the plot top', () => {
        const options = optionsFor(preds, [], -18000, { visibleRange: () => range });
        // Above would be 2 + 16 - 40 - 10 = -32, off the top.
        expect(position(options, at(curveX, 1150, 2)).y).toBe(2 + 16 + 10);
        const withExtreme = optionsFor(preds, extremes, -18000, { visibleRange: () => range });
        expect(position(withExtreme, at(highAt, 1150), { plotX: 1150, plotY: 3 }).y).toBe(3 + 16 + 10);
    });

    it('positioner flips below when above would cross the plot top', () => {
        const options = optionsFor(preds, [], -18000, { visibleRange: () => range });
        const pos = (plotY: number) =>
            options.tooltip.positioner.call(
                { chart: { plotLeft: 0, plotTop: 60, get: () => undefined } },
                W,
                H,
                at(curveX, 1150, plotY),
            );
        // Above: 20 + 60 - 40 - 10 = 30, which is under the plot top (60), so flip below.
        expect(pos(20).y).toBe(20 + 60 + 10);
        // Above: 120 + 60 - 40 - 10 = 130, which fits, so stay above.
        expect(pos(120).y).toBe(120 + 60 - 40 - 10);
    });
});

describe('loaded-data hover checks', () => {
    const MIN = 60_000;
    const a = ts('2027-03-14T00:00:00Z');
    // Day one loaded, day two missing, day three loaded.
    const day1 = buildPredictions('2027-03-14T00:00:00Z', '2027-03-14T23:54:00Z', () => 0);
    const day3 = buildPredictions('2027-03-16T00:00:00Z', '2027-03-16T23:54:00Z', () => 0);
    const times = loadedTimes({ predictions: [...day3, ...day1], extremes: [] });
    const lastOfDay1 = ts('2027-03-14T23:54:00Z');
    const firstOfDay3 = ts('2027-03-16T00:00:00Z');

    it('threshold is well above the 6-minute prediction spacing and at most half the null-gap span', () => {
        expect(LOADED_HOVER_MS).toBe(30 * MIN);
        expect(LOADED_HOVER_MS).toBeGreaterThan(6 * MIN);
        expect(LOADED_HOVER_MS).toBeLessThanOrEqual(MS_PER_HOUR / 2);
    });

    it('loadedTimes merges predictions and extremes in time order', () => {
        const t = loadedTimes({
            predictions: [{ timestamp: 30, localTime: '', height: 1 }, { timestamp: 10, localTime: '', height: 1 }],
            extremes: [{ type: 'HIGH', timestamp: 20, localTime: '', height: 2 }],
        });
        expect(t).toEqual([10, 20, 30]);
        expect(loadedTimes({ predictions: null as any, extremes: null as any })).toEqual([]);
    });

    it('counts times on and between loaded points as loaded', () => {
        expect(isLoadedTime(a, times)).toBe(true);
        expect(isLoadedTime(a + 3 * MIN, times)).toBe(true);
        expect(isLoadedTime(a + 12 * MS_PER_HOUR + 1, times)).toBe(true);
    });

    it('treats the middle of a missing day as a gap but keeps the edges of loaded days', () => {
        expect(isLoadedTime(lastOfDay1 + 10 * MIN, times)).toBe(true);
        expect(isLoadedTime(lastOfDay1 + LOADED_HOVER_MS, times)).toBe(true);
        expect(isLoadedTime(lastOfDay1 + LOADED_HOVER_MS + 1, times)).toBe(false);
        expect(isLoadedTime(ts('2027-03-15T12:00:00Z'), times)).toBe(false);
        expect(isLoadedTime(firstOfDay3 - LOADED_HOVER_MS - 1, times)).toBe(false);
        expect(isLoadedTime(firstOfDay3 - 10 * MIN, times)).toBe(true);
    });

    it('treats time before the first and after the last loaded point as a gap', () => {
        expect(isLoadedTime(a - LOADED_HOVER_MS - 1, times)).toBe(false);
        expect(isLoadedTime(a - 5 * MIN, times)).toBe(true);
        const last = times[times.length - 1];
        expect(isLoadedTime(last + 5 * MIN, times)).toBe(true);
        expect(isLoadedTime(last + 2 * MS_PER_HOUR, times)).toBe(false);
    });

    it('treats every time as a gap when nothing is loaded', () => {
        expect(isLoadedTime(a, [])).toBe(false);
    });

    describe('tooltip and crosshair follow the pointer time', () => {
        const gapTime = ts('2027-03-15T12:00:00Z');
        let pointer: number | null;
        const build = () =>
            buildStripOptions({
                data: { predictions: [...day1, ...day3], extremes: [] },
                window: { startTime: a, endTime: a + 72 * MS_PER_HOUR },
                yRange: { min: 0, max: 10 },
                offsetAt: () => 0,
                now: a,
                dayStarts: [],
                isDragging: () => false,
                visibleRange: () => ({ left: 0, right: 1e9 }),
                pointerTime: () => pointer,
            }) as any;

        beforeEach(() => {
            pointer = null;
        });

        it('formatter hides the snapped neighbor when the pointer is in a gap', () => {
            const options = build();
            // Highcharts snaps to the nearest point (the last of day one).
            const snapped = { x: lastOfDay1, y: 5 };
            pointer = lastOfDay1 + 2 * MIN;
            expect(options.tooltip.formatter.call(snapped)).toContain('11:54 PM');
            pointer = gapTime;
            expect(options.tooltip.formatter.call(snapped)).toBe(false);
            pointer = null; // no pointer seen yet: no time to check
            expect(options.tooltip.formatter.call(snapped)).toContain('11:54 PM');
        });

        it('mouseOver in a gap draws no crosshair, removes the old one, and blocks the tooltip', () => {
            const options = build();
            const addPlotLine = jest.fn();
            const removePlotLine = jest.fn();
            const refresh = jest.fn();
            const ctx = {
                x: lastOfDay1,
                series: { chart: { xAxis: [{ addPlotLine, removePlotLine }], get: jest.fn(), tooltip: { refresh } } },
            };
            pointer = lastOfDay1;
            options.plotOptions.series.point.events.mouseOver.call(ctx);
            expect(addPlotLine).toHaveBeenCalledTimes(1);

            pointer = gapTime;
            removePlotLine.mockClear();
            const result = options.plotOptions.series.point.events.mouseOver.call(ctx);
            expect(result).toBe(false);
            expect(addPlotLine).toHaveBeenCalledTimes(1);
            expect(removePlotLine).toHaveBeenCalledWith(CROSSHAIR_ID);
            expect(refresh).not.toHaveBeenCalled();
        });
    });

    describe('installGapHoverGuard on a real chart', () => {
        let container: HTMLDivElement;
        let chart: Highcharts.Chart;
        const start = a;
        const xFor = (t: number) => msToPx(t - start);
        const move = (t: number, type = 'mousemove') => {
            const target = chart.container.querySelector('svg') as SVGElement;
            const e = new MouseEvent(type, { bubbles: true, cancelable: true });
            Object.defineProperty(e, 'pageX', { value: xFor(t) });
            Object.defineProperty(e, 'pageY', { value: 100 });
            target.dispatchEvent(e);
        };

        beforeEach(() => {
            container = document.createElement('div');
            document.body.appendChild(container);
            chart = Highcharts.chart(
                container,
                buildStripOptions({
                    data: { predictions: [...day1, ...day3], extremes: [] },
                    window: { startTime: start, endTime: start + 72 * MS_PER_HOUR },
                    yRange: { min: 0, max: 10 },
                    offsetAt: () => 0,
                    now: start,
                    dayStarts: [],
                    isDragging: () => false,
                    visibleRange: () => ({ left: 0, right: 1e9 }),
                }),
            );
        });

        afterEach(() => {
            chart.destroy();
            container.remove();
        });

        it('reports the time under the pointer and lets loaded-time events reach Highcharts', () => {
            const onTime = jest.fn();
            const run = jest.spyOn(chart.pointer as any, 'runPointActions');
            const dispose = installGapHoverGuard(chart, t => isLoadedTime(t, times), onTime);
            const t = ts('2027-03-14T12:00:00Z');
            move(t);
            expect(onTime).toHaveBeenCalledTimes(1);
            expect(Math.abs(onTime.mock.calls[0][0] - t)).toBeLessThanOrEqual(MS_PER_HOUR / 15);
            expect(run).toHaveBeenCalled();
            dispose();
        });

        it('hides a visible tooltip and crosshair when the pointer moves into a gap, and Highcharts never sees the move', () => {
            const onTime = jest.fn();
            const dispose = installGapHoverGuard(chart, t => isLoadedTime(t, times), onTime);
            const series = chart.series[0];
            const edge = series.points.find(p => p.x === lastOfDay1)!;
            chart.tooltip!.refresh([edge]);
            chart.hoverPoint = edge;
            chart.xAxis[0].addPlotLine({ id: CROSSHAIR_ID, value: lastOfDay1, color: '#666', width: 1 });
            expect((chart.tooltip as any).isHidden).toBe(false);

            const run = jest.spyOn(chart.pointer as any, 'runPointActions');
            move(ts('2027-03-15T12:00:00Z'));
            expect(run).not.toHaveBeenCalled();
            expect((chart.tooltip as any).isHidden).toBe(true);
            expect(chart.hoverPoint).toBeFalsy();
            const lines = (chart.xAxis[0] as any).plotLinesAndBands as Array<{ id?: string }>;
            expect(lines.some(l => l.id === CROSSHAIR_ID)).toBe(false);

            // A tap in the gap is stopped as well.
            move(ts('2027-03-15T12:00:00Z'), 'touchstart');
            expect(run).not.toHaveBeenCalled();
            expect(onTime).toHaveBeenCalledTimes(2);
            dispose();
        });

        it('dispose removes the listeners', () => {
            const onTime = jest.fn();
            installGapHoverGuard(chart, () => false, onTime)();
            move(ts('2027-03-15T12:00:00Z'));
            expect(onTime).not.toHaveBeenCalled();
        });
    });
});

describe('buildStripOptions zoom scale', () => {
    const preds = buildPredictions('2027-03-14T06:00:00Z', '2027-03-15T06:00:00Z', () => -18000);
    const span = preds[preds.length - 1].timestamp - preds[0].timestamp;
    const dayStart = ts('2027-03-14T05:00:00Z');
    const make = (overrides: Partial<StripOptionsInput> = {}) =>
        optionsFor(preds, [], -18000, { dayStarts: [dayStart], ...overrides });

    it('defaults to 15 px/hour and 6-hour labeled ticks', () => {
        const o = make();
        expect(o.chart.width).toBe(msToPx(span));
        expect(o.xAxis.tickInterval).toBe(6 * MS_PER_HOUR);
        expect(o.xAxis.labels.enabled).not.toBe(false);
    });

    it('zoomed: width follows the scale; 12-hour ticks at 10 px/h', () => {
        const o = make({ pxPerHour: 10 });
        expect(o.chart.width).toBe(msToPx(span, 10));
        expect(o.xAxis.tickInterval).toBe(12 * MS_PER_HOUR);
    });

    it('week view: no hour labels, short day captions', () => {
        const o = make({ pxPerHour: 2 });
        expect(o.xAxis.labels.enabled).toBe(false);
        const dayLine = o.xAxis.plotLines.find((p: any) => p.id?.startsWith('day-'));
        expect(dayLine.label.text).toMatch(/^[A-Z][a-z]{2} \d{1,2}$/);
    });

    it('week view hides x tick marks; hour-tick scales keep the default', () => {
        expect(make({ pxPerHour: 2 }).xAxis.tickWidth).toBe(0);
        expect(make().xAxis.tickWidth).toBe(1);
        expect(make({ pxPerHour: 10 }).xAxis.tickWidth).toBe(1);
    });

    it('formatDayLabel short form', () => {
        expect(formatDayLabel(Date.UTC(2026, 11, 1, 8), () => -8 * 3600, true)).toBe('Tue 1');
    });
});
