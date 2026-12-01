import type Highcharts from 'highcharts';
import type { Point } from 'highcharts';
import { MS_PER_DAY, MS_PER_HOUR, msToPx, PX_PER_HOUR, RenderWindow, YRange, yTicks } from '@/utils/chartScale';
import { tickIntervalFor, shortDayLabels } from '@/utils/chartZoom';
import { formatStationTime, OffsetLookup } from '@/utils/dateTime';
import { DayData } from '@/utils/tideDays';

/** Height of the moon band above the plot (phases, distance and apsides). */
export const MOON_ROW_HEIGHT = 44;
export const CHART_HEIGHT = 344;
export const PLOT_MARGIN = { top: 16 + MOON_ROW_HEIGHT, right: 0, bottom: 56, left: 0 };

const NEAREST_EXTREME_THRESHOLD_MS = 900_000; // 15 minutes
const MAX_GAP_MS = MS_PER_HOUR;
/**
 * The pointer counts as over loaded data when a loaded point is at most this
 * far away. Predictions are 6 minutes apart, so ordinary hovering is always
 * well inside it, and every time on a drawn segment (points at most
 * MAX_GAP_MS apart) is within half of MAX_GAP_MS of an endpoint. Past it
 * (7.5 px at 15 px/hour) the pointer is off the end of the curve: in an
 * unloaded day, a null gap, or before the first or after the last point.
 */
export const LOADED_HOVER_MS = MAX_GAP_MS / 2;
export const CROSSHAIR_ID = 'custom-crosshair';
/** Gap between the tooltip and its point. */
const TOOLTIP_GAP = 10;
/** Minimum gap between the tooltip and the visible viewport edge. */
const TOOLTIP_EDGE_PAD = 4;

/** Horizontal chart-pixel range currently visible through the viewport. */
export interface VisibleRange {
    left: number;
    right: number;
}

/** Pixels from the chart top for a height value. */
export const plotYFor = (value: number, range: YRange): number =>
    PLOT_MARGIN.top +
    ((range.max - value) / (range.max - range.min)) *
        (CHART_HEIGHT - PLOT_MARGIN.top - PLOT_MARGIN.bottom);

/** Station-local day label such as "Tue Dec 1", or "Tue 1" when `short`. */
export const formatDayLabel = (t: number, offsetAt: OffsetLookup, short = false): string => {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'UTC',
        weekday: 'short',
        month: 'short',
        day: 'numeric',
    }).formatToParts(new Date(t + offsetAt(t) * 1000));
    const get = (type: string) => parts.find(p => p.type === type)?.value ?? '';
    return short ? `${get('weekday')} ${get('day')}` : `${get('weekday')} ${get('month')} ${get('day')}`;
};

export const NOW_LINE_ID = 'now-line';

/**
 * The red Now line. The strip options draw it once; TideChart moves it each
 * minute with removePlotLine/addPlotLine instead of rebuilding the options.
 */
export const nowPlotLine = (now: number): Highcharts.XAxisPlotLinesOptions => ({
    id: NOW_LINE_ID,
    color: '#FF4444',
    width: 2,
    value: now,
    zIndex: 3,
    label: {
        text: 'Now',
        style: { color: '#FF4444', fontSize: '12px' },
        rotation: 0,
        align: 'right',
        x: -10,
    },
});

/** Every loaded prediction and extreme time, ascending. */
export const loadedTimes = (data: DayData): number[] =>
    [...(data.predictions ?? []), ...(data.extremes ?? [])]
        .map(p => p.timestamp)
        .sort((a, b) => a - b);

/** Whether `t` is within LOADED_HOVER_MS of a time in the sorted `times`. */
export function isLoadedTime(t: number, times: readonly number[]): boolean {
    // Binary search for the first time >= t; the nearest is it or the one before.
    let lo = 0;
    let hi = times.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (times[mid] < t) lo = mid + 1;
        else hi = mid;
    }
    const after = lo < times.length ? times[lo] - t : Infinity;
    const before = lo > 0 ? t - times[lo - 1] : Infinity;
    return Math.min(after, before) <= LOADED_HOVER_MS;
}

/** Pointer events Highcharts turns into hover tooltips. */
const HOVER_EVENTS = ['mousemove', 'touchstart', 'touchmove'] as const;

/**
 * With a shared tooltip Highcharts snaps to the nearest point however far
 * away it is, so hovering an unloaded gap would show a neighboring day's
 * value. This capture-phase listener on the chart container runs before
 * Highcharts' own handlers: it reports the time under the pointer and, in a
 * gap, clears any hover (tooltip, marker, crosshair) and stops the event so
 * Highcharts never snaps to a point. Returns a function that removes it.
 *
 * Chart x comes from pointer.normalize: TideChart clears the cached chart
 * position whenever the strip's transform changes, so it is strip-local.
 */
export function installGapHoverGuard(
    chart: Highcharts.Chart,
    isLoaded: (t: number) => boolean,
    onPointerTime: (t: number) => void,
): () => void {
    const container = chart.container;
    const handler = (e: Event) => {
        const axis = chart.xAxis[0];
        const pointer = chart.pointer;
        if (!axis || !pointer) return;
        const { chartX } = pointer.normalize(e as PointerEvent);
        const t = axis.toValue(chartX);
        onPointerTime(t);
        if (isLoaded(t)) return;
        e.stopImmediatePropagation();
        pointer.reset(false, 0);
        axis.removePlotLine(CROSSHAIR_ID);
    };
    for (const type of HOVER_EVENTS) {
        container.addEventListener(type, handler, { capture: true, passive: true });
    }
    return () => {
        for (const type of HOVER_EVENTS) container.removeEventListener(type, handler, { capture: true });
    };
}

export interface StripOptionsInput {
    data: DayData;
    window: RenderWindow;
    yRange: YRange;
    offsetAt: OffsetLookup;
    /** Where the Now line starts; TideChart moves it afterwards (nowPlotLine). */
    now: number;
    /** Station-midnight instants inside the window. */
    dayStarts: number[];
    isDragging: () => boolean;
    /**
     * The chart-pixel x range visible through the clipped viewport, read
     * when a tooltip is placed (the strip moves without rebuilding options).
     */
    visibleRange: () => VisibleRange;
    /**
     * The time under the pointer (installGapHoverGuard reports it), or null
     * before any pointer event. A pointer in an unloaded gap gets no tooltip
     * or crosshair, whichever point Highcharts snapped to.
     */
    pointerTime?: () => number | null;
    /** Chart scale in pixels per hour; defaults to PX_PER_HOUR. */
    pxPerHour?: number;
}

export function buildStripOptions(input: StripOptionsInput): Highcharts.Options {
    const { data, window, yRange, offsetAt, now, dayStarts, isDragging, visibleRange } = input;
    const pointerTime = input.pointerTime ?? (() => null);
    const pxPerHour = input.pxPerHour ?? PX_PER_HOUR;
    const tickInterval = tickIntervalFor(pxPerHour);
    const shortDays = shortDayLabels(pxPerHour);
    const predictions = data.predictions ?? [];
    const extremes = data.extremes ?? [];

    const findNearestExtreme = (timestamp: number, threshold: number = NEAREST_EXTREME_THRESHOLD_MS) => {
        let nearestExtreme = null;
        let minDistance = threshold;
        for (const extreme of extremes) {
            const distance = Math.abs(extreme.timestamp - timestamp);
            if (distance < minDistance) {
                minDistance = distance;
                nearestExtreme = extreme;
            }
        }
        return nearestExtreme;
    };

    const merged = [
        ...predictions.map(p => ({ x: p.timestamp, y: p.height, isExtreme: false, type: '' })),
        ...extremes.map(e => ({ x: e.timestamp, y: e.height, isExtreme: true, type: e.type })),
    ].sort((a, b) => a.x - b.x);

    const times = merged.map(p => p.x);
    /** Whether the pointer is in an unloaded gap (unknown counts as not). */
    const pointerInGap = (): boolean => {
        const t = pointerTime();
        return t !== null && !isLoadedTime(t, times);
    };

    const seriesData: Array<Record<string, unknown>> = [];
    merged.forEach((point, i) => {
        if (i > 0 && point.x - merged[i - 1].x > MAX_GAP_MS) {
            seriesData.push({ x: (point.x + merged[i - 1].x) / 2, y: null });
        }
        seriesData.push({
            x: point.x,
            y: point.y,
            id: point.isExtreme ? `extreme-${point.x}` : undefined,
            marker: point.isExtreme
                ? {
                      enabled: true,
                      symbol: point.type === 'HIGH' ? 'triangle' : 'triangle-down',
                      radius: 6,
                      fillColor: point.type === 'HIGH' ? '#2E7D32' : '#C62828',
                      lineWidth: 1,
                      lineColor: '#FFFFFF',
                  }
                : undefined,
        });
    });

    const toNumber = (v: string | number) => (typeof v === 'string' ? parseInt(v) : v);

    return {
        chart: {
            type: 'spline',
            width: msToPx(window.endTime - window.startTime, pxPerHour),
            height: CHART_HEIGHT,
            margin: [PLOT_MARGIN.top, PLOT_MARGIN.right, PLOT_MARGIN.bottom, PLOT_MARGIN.left],
            animation: false,
            reflow: false,
            panning: { enabled: false },
            zooming: { type: undefined },
            style: { fontFamily: 'var(--font-geist-sans)' },
            events: {
                render: function () {
                    // Remove any existing custom crosshair
                    const axis = this.xAxis[0];
                    axis.removePlotLine(CROSSHAIR_ID);
                },
            },
        },
        title: { text: undefined },
        xAxis: {
            type: 'datetime',
            min: window.startTime,
            max: window.endTime,
            tickInterval: tickInterval ?? MS_PER_DAY,
            // Week view hides the marks at UTC midnights. Set explicitly both ways: Axis.update merges, so omitting it would keep 0.
            tickWidth: tickInterval === null ? 0 : 1,
            crosshair: false,
            labels: {
                enabled: tickInterval !== null,
                formatter: function () {
                    const v = toNumber(this.value);
                    return formatStationTime(v, offsetAt(v));
                },
                style: { fontSize: '12px' },
            },
            plotLines: [
                nowPlotLine(now),
                ...dayStarts.map(t => ({
                    id: `day-${t}`,
                    color: '#BDBDBD',
                    width: 1,
                    value: t,
                    zIndex: 2,
                    label: {
                        text: formatDayLabel(t, offsetAt, shortDays),
                        style: { color: '#757575', fontSize: '12px' },
                        verticalAlign: 'bottom' as const,
                        y: -4,
                        rotation: 0,
                    },
                })),
            ],
        },
        yAxis: {
            min: yRange.min,
            max: yRange.max,
            tickPositions: yTicks(yRange),
            // Keep the exact range; by default Highcharts snaps the extremes to
            // the first and last tick, which would clip the curve and misalign
            // the overlay labels.
            startOnTick: false,
            endOnTick: false,
            labels: { enabled: false },
            title: { text: undefined },
            gridLineWidth: 1,
        },
        tooltip: {
            shared: true,
            snap: 0,
            followTouchMove: false,
            formatter: function (this: Point) {
                if (isDragging() || pointerInGap()) return false;
                if (!this || !this.x) return '';

                const nearestExtreme = findNearestExtreme(this.x);
                if (nearestExtreme) {
                    return `
                        <b>${formatStationTime(nearestExtreme.timestamp, offsetAt(nearestExtreme.timestamp))}</b><br/>
                        Height: ${nearestExtreme.height.toFixed(2)} ft<br/>
                        <strong>${nearestExtreme.type} Tide</strong>
                    `;
                }

                return `
                    <b>${formatStationTime(this.x, offsetAt(this.x))}</b><br/>
                    Height: ${(this.y || 0).toFixed(2)} ft
                `;
            },
            positioner: function (labelWidth, labelHeight, point) {
                let anchorX = point.plotX;
                let anchorY = point.plotY;
                const nearestExtreme = findNearestExtreme(point.x);
                if (nearestExtreme) {
                    const extremePoint = this.chart.get(`extreme-${nearestExtreme.timestamp}`) as Highcharts.Point;
                    if (extremePoint?.plotX != null && extremePoint?.plotY != null) {
                        anchorX = extremePoint.plotX;
                        anchorY = extremePoint.plotY;
                    }
                }
                // The strip is clipped by the viewport: keep the label inside
                // the visible part, preferring the left edge when it can't fit.
                const { left, right } = visibleRange();
                const centered = anchorX + this.chart.plotLeft - labelWidth / 2;
                const x = Math.max(
                    left + TOOLTIP_EDGE_PAD,
                    Math.min(centered, right - labelWidth - TOOLTIP_EDGE_PAD),
                );
                // Above the point, or below it when above would cross the plot
                // top (into the moon row).
                const pointY = anchorY + this.chart.plotTop;
                const above = pointY - labelHeight - TOOLTIP_GAP;
                return { x, y: above < this.chart.plotTop ? pointY + TOOLTIP_GAP : above };
            },
        },
        plotOptions: {
            series: {
                animation: false,
                states: { hover: { enabled: true, lineWidth: 2 } },
                point: {
                    events: {
                        mouseOver: function () {
                            // No redraw mid-drag.
                            if (isDragging()) return;
                            if (pointerInGap()) {
                                // No crosshair, and no tooltip (false skips its refresh).
                                this.series.chart.xAxis[0].removePlotLine(CROSSHAIR_ID);
                                return false;
                            }
                            const nearestExtreme = findNearestExtreme(this.x);
                            if (nearestExtreme) {
                                const extremePoint = this.series.chart.get(
                                    `extreme-${nearestExtreme.timestamp}`
                                ) as Highcharts.Point;
                                if (extremePoint && extremePoint !== this) {
                                    const xAxis = this.series.chart.xAxis[0];
                                    xAxis.removePlotLine(CROSSHAIR_ID);
                                    xAxis.addPlotLine({
                                        value: nearestExtreme.timestamp,
                                        color: '#666666',
                                        width: 1,
                                        id: CROSSHAIR_ID,
                                        zIndex: 5,
                                    });
                                    this.series.chart.tooltip.refresh(extremePoint);
                                }
                                return false; // Prevent default hover behavior
                            }

                            const xAxis = this.series.chart.xAxis[0];
                            xAxis.removePlotLine(CROSSHAIR_ID);
                            xAxis.addPlotLine({
                                value: this.x,
                                color: '#666666',
                                width: 1,
                                id: CROSSHAIR_ID,
                                zIndex: 5,
                            });
                        },
                    },
                },
            },
        },
        series: [
            {
                name: 'Predicted Level',
                type: 'spline',
                color: '#4A90E2',
                connectNulls: false,
                data: seriesData,
            },
        ],
        legend: { enabled: false },
        credits: { enabled: false },
        accessibility: {
            enabled: false,
            description: 'This chart shows the predicted tide levels over time.',
            announceNewData: { enabled: true },
            point: {
                valueDescriptionFormat: '{index}. {xDescription}, tide height: {value} feet.',
            },
        },
    };
}
