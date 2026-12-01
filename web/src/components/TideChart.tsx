'use client';

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Highcharts from 'highcharts';
import HighchartsReact from 'highcharts-react-official';
import { Box, Button } from '@mui/material';
import MyLocationIcon from '@mui/icons-material/MyLocation';
import { useTideContext } from '@/context/TideContext';
import { useTideDays } from '@/hooks/useTideDays';
import { useChartPan } from '@/hooks/useChartPan';
import { useElementWidth } from '@/hooks/useElementWidth';
import YAxisOverlay from '@/components/YAxisOverlay';
import {
    buildStripOptions,
    CHART_HEIGHT,
    installGapHoverGuard,
    isLoadedTime,
    loadedTimes,
    NOW_LINE_ID,
    nowPlotLine,
    VisibleRange,
} from '@/components/tideChartOptions';
import {
    computeYRange,
    MS_PER_DAY,
    MS_PER_HOUR,
    msToPx,
    needsRewindow,
    pxToMs,
    RenderWindow,
    renderWindowFor,
    stripTranslateX,
    YRange,
} from '@/utils/chartScale';
import {
    addDays,
    dataSignature,
    dayKeyAt,
    dayKeysBetween,
    stationMidnightOf,
} from '@/utils/tideDays';
import type { PanCallbacks, PanController } from '@/utils/panController';

/** Days loaded beyond each edge of the viewport. */
const PREFETCH_PAD_MS = 2 * MS_PER_DAY;
const PREFETCH_THROTTLE_MS = 200;
const CLOCK_TICK_MS = 60_000;
/** The Now button shows only when now is further than this from the center. */
const SHOW_NOW_THRESHOLD_MS = MS_PER_HOUR;
/** Chart.update flags: redraw, one-to-one arrays, no animation. */
const UPDATE_ARGS: [boolean, boolean, boolean] = [true, true, false];
const LOAD_ERROR_TEXT = "Couldn't load tides";
const VIEWPORT_LABEL =
    'Tide chart. Drag or use arrow keys to move through time; Home returns to now.';

/** Returns the first value seen for `key`, until `key` changes. */
function useStableValue<T>(value: T, key: string): T {
    const ref = useRef<{ key: string; value: T } | null>(null);
    if (ref.current === null || ref.current.key !== key) ref.current = { key, value };
    return ref.current.value;
}

const sameWindow = (a: RenderWindow, b: RenderWindow): boolean =>
    a.startTime === b.startTime && a.endTime === b.endTime;

interface WindowDay {
    key: string;
    start: number;
    end: number;
}

/**
 * Fixed-scale (15 px/hour) tide chart. A wide Highcharts strip covering the
 * rendered window slides inside a clipped viewport by CSS transform; drag,
 * momentum, wheel, and keys move it without a chart redraw. Days load in the
 * background as the view nears them.
 */
export default function TideChart() {
    const { tideData } = useTideContext();
    const station = tideData?.nearestStation ?? null;
    const { version, status, offsetAt, ensureRange, pointsBetween, heightExtent } = useTideDays(
        station,
        tideData,
    );

    const viewportRef = useRef<HTMLDivElement | null>(null);
    const [viewportEl, setViewportEl] = useState<HTMLDivElement | null>(null);
    const setViewport = useCallback((el: HTMLDivElement | null) => {
        viewportRef.current = el;
        setViewportEl(el);
    }, []);
    const stripRef = useRef<HTMLDivElement | null>(null);
    const chartRef = useRef<HighchartsReact.RefObject>(null);

    const width = useElementWidth(viewportEl);
    const widthRef = useRef(width);
    widthRef.current = width;

    const [win, setWin] = useState<RenderWindow>(() =>
        renderWindowFor(Date.now(), offsetAt, widthRef.current),
    );
    const [storedYRange, setYRange] = useState<YRange | null>(null);
    const [showNow, setShowNow] = useState(false);
    const [now, setNow] = useState(() => Date.now());
    const nowRef = useRef(now);
    nowRef.current = now;

    // The range from the context's seed, so the first render (and the first
    // after a station change) can draw before the cache effect runs.
    const seedYRange = useMemo(
        () => computeYRange(null, (tideData?.predictions ?? []).map((p) => p.height)),
        [tideData],
    );

    // A new station starts over: fresh y-range and window, centered on now.
    // useChartPan recreates the controller for the same render (resetKey).
    const [viewStation, setViewStation] = useState(station);
    if (viewStation !== station) {
        setViewStation(station);
        setYRange(null);
        setShowNow(false);
        setWin(renderWindowFor(Date.now(), offsetAt, widthRef.current));
    }

    /** The window the strip is drawn for; the transform must use this one. */
    const committedWinRef = useRef(win);
    /** The latest window asked for, possibly not rendered yet. */
    const requestedWinRef = useRef(win);
    const lastPrefetchRef = useRef(-Infinity);
    const controllerRef = useRef<PanController | null>(null);

    /** The strip's current translate, or null before the controller exists. */
    const currentTranslateX = useCallback((): number | null => {
        const controller = controllerRef.current;
        if (!controller) return null;
        return stripTranslateX(committedWinRef.current.startTime, controller.center, widthRef.current);
    }, []);

    const applyTransform = useCallback(() => {
        const strip = stripRef.current;
        const x = currentTranslateX();
        if (!strip || x === null) return;
        strip.style.transform = `translate3d(${x}px,0,0)`;
        // Highcharts caches the container's page position for hover and tap
        // hit-testing and only clears it on reflow (off here), mouseenter or
        // mouseleave, or a parent scroll; a transform changes none of those.
        const pointer = chartRef.current?.chart?.pointer as { chartPosition?: unknown } | undefined;
        if (pointer) delete pointer.chartPosition;
    }, [currentTranslateX]);

    const prefetchAround = useCallback(
        (center: number) => {
            const half = pxToMs(widthRef.current) / 2 + PREFETCH_PAD_MS;
            ensureRange(center - half, center + half);
        },
        [ensureRange],
    );

    const rewindowIfNeeded = useCallback(
        (center: number) => {
            if (!needsRewindow(requestedWinRef.current, center, widthRef.current)) return;
            const next = renderWindowFor(center, offsetAt, widthRef.current);
            if (sameWindow(next, requestedWinRef.current)) return;
            requestedWinRef.current = next;
            setWin(next);
        },
        [offsetAt],
    );

    const setCursor = (cursor: string) => {
        if (viewportRef.current) viewportRef.current.style.cursor = cursor;
    };

    // Callbacks read the current controller through the ref: a disposed one
    // (after a station change) may still emit a final settle.
    const callbacks: PanCallbacks = {
        onMove: () => {
            const controller = controllerRef.current;
            if (!controller) return;
            applyTransform();
            const t = Date.now();
            // A glide prefetches around its predicted stop (onGlideTarget) instead.
            if (!controller.isGliding() && t - lastPrefetchRef.current >= PREFETCH_THROTTLE_MS) {
                lastPrefetchRef.current = t;
                prefetchAround(controller.center);
            }
            rewindowIfNeeded(controller.center);
        },
        onSettle: () => {
            const controller = controllerRef.current;
            if (!controller) return;
            setCursor('');
            prefetchAround(controller.center);
            rewindowIfNeeded(controller.center);
            setShowNow(Math.abs(controller.center - Date.now()) > SHOW_NOW_THRESHOLD_MS);
        },
        onGlideTarget: (stop) => {
            setCursor('');
            prefetchAround(stop);
        },
        onDragStart: () => {
            setCursor('grabbing');
            const chart = chartRef.current?.chart;
            if (!chart) return;
            chart.tooltip.hide(0);
            chart.xAxis[0]?.removePlotLine('custom-crosshair');
        },
        onFollowingChange: () => {},
        onZoomStart: () => {},
    };
    const { controller } = useChartPan(viewportRef, station, callbacks);
    controllerRef.current = controller;

    const yRange = storedYRange ?? seedYRange;
    const ready = tideData !== null && yRange !== null;

    // A new controller emits nothing when created, and a redraw for a new
    // window or width moves the strip's origin: place the strip from the
    // controller's center before paint, so the view never jumps.
    useLayoutEffect(() => {
        committedWinRef.current = win;
        requestedWinRef.current = win;
        applyTransform();
        // A wider viewport may need a wider window.
        rewindowIfNeeded(controller.center);
    }, [win, width, controller, ready, applyTransform, rewindowIfNeeded]);

    // Load the days around the starting view (and again for a new station).
    useEffect(() => {
        prefetchAround(controller.center);
    }, [controller, width, prefetchAround]);

    // The range only grows for a station; keep the same object when unchanged.
    // It starts from the seed range the first render drew with.
    useEffect(() => {
        const extent = heightExtent();
        setYRange((stored) => {
            const prev = stored ?? seedYRange;
            const next = computeYRange(prev, extent ? [extent.min, extent.max] : []);
            return prev && next && prev.min === next.min && prev.max === next.max ? prev : next;
        });
    }, [version, heightExtent, seedYRange]);

    useEffect(() => {
        const timer = setInterval(() => {
            const t = Date.now();
            setNow(t);
            const controller = controllerRef.current;
            if (!controller) return;
            controller.followTo(t);
            // A still, non-following view drifts away from now as time passes.
            if (!controller.isDragging() && !controller.isGliding()) {
                setShowNow(Math.abs(controller.center - t) > SHOW_NOW_THRESHOLD_MS);
            }
        }, CLOCK_TICK_MS);
        return () => clearInterval(timer);
    }, []);

    // `version` stands in for the cache contents, which offsetAt reads.
    const days = useMemo<WindowDay[]>(() => {
        void version;
        const keys = dayKeysBetween(
            dayKeyAt(win.startTime, offsetAt),
            dayKeyAt(win.endTime - 1, offsetAt),
        );
        return keys.map((key) => ({
            key,
            start: stationMidnightOf(key, offsetAt),
            end: stationMidnightOf(addDays(key, 1), offsetAt),
        }));
    }, [win, offsetAt, version]);
    // Every chunk arrival bumps `version`, but the chart redraws only when
    // what it shows changed: same-content values keep their identity, so
    // options (and HighchartsReact, which is memo'd) stay put.
    const starts = days.map((d) => d.start);
    const dayStarts = useStableValue(starts, starts.join(','));
    const freshData = useMemo(() => {
        void version;
        return pointsBetween(win.startTime, win.endTime);
    }, [version, win, pointsBetween]);
    const data = useStableValue(
        freshData,
        `${win.startTime}:${win.endTime}:${dataSignature(freshData)}`,
    );

    const isDragging = useCallback(() => controllerRef.current?.isDragging() ?? false, []);
    // Read live by the tooltip positioner: the strip moves by transform
    // without rebuilding the options. Visible chart x is [-translateX, -translateX + width].
    const visibleRange = useCallback((): VisibleRange => {
        const x = currentTranslateX() ?? 0;
        return { left: -x, right: -x + widthRef.current };
    }, [currentTranslateX]);

    // The time under the pointer, set by the gap guard before Highcharts
    // handles the event; read by the tooltip formatter and mouseOver.
    const pointerTimeRef = useRef<number | null>(null);
    const pointerTime = useCallback(() => pointerTimeRef.current, []);
    const times = useMemo(() => loadedTimes(data), [data]);
    const timesRef = useRef(times);
    timesRef.current = times;

    // `now` is read from a ref: the minute tick moves only the Now line
    // (below), so it never rebuilds the options and their 2-3k points.
    const options = useMemo(
        () =>
            yRange
                ? buildStripOptions({
                      data,
                      window: win,
                      yRange,
                      offsetAt,
                      now: nowRef.current,
                      dayStarts,
                      isDragging,
                      visibleRange,
                      pointerTime,
                  })
                : null,
        [data, win, yRange, offsetAt, dayStarts, isDragging, visibleRange, pointerTime],
    );

    // Move the Now line each minute, and put it back at the current time after
    // any options rebuild (HighchartsReact applies those in a layout effect,
    // so this runs after chart.update).
    useEffect(() => {
        const axis = chartRef.current?.chart?.xAxis?.[0];
        if (!axis || !options) return;
        axis.removePlotLine(NOW_LINE_ID);
        axis.addPlotLine(nowPlotLine(now));
    }, [now, options]);

    // No tooltip or crosshair over unloaded days. The chart is created when
    // it first mounts and updated in place afterwards, so install once per mount.
    const chartShown = Boolean(tideData && yRange && options);
    useEffect(() => {
        const chart = chartRef.current?.chart;
        if (!chartShown || !chart?.container) return;
        return installGapHoverGuard(
            chart,
            (t) => isLoadedTime(t, timesRef.current),
            (t) => {
                pointerTimeRef.current = t;
            },
        );
    }, [chartShown]);

    if (!tideData || !yRange || !options) return null;

    // `status` is a live map; this render was triggered by its `version`.
    const errorDays = days.filter((d) => status.get(d.key) === 'error');

    return (
        <Box width="100%">
            <Box
                ref={setViewport}
                data-testid="tide-viewport"
                tabIndex={0}
                role="region"
                aria-label={VIEWPORT_LABEL}
                sx={{
                    position: 'relative',
                    overflow: 'hidden',
                    height: CHART_HEIGHT,
                    touchAction: 'pan-y pinch-zoom',
                    cursor: 'grab',
                    userSelect: 'none',
                    WebkitUserSelect: 'none',
                }}
            >
                <Box
                    ref={stripRef}
                    data-testid="tide-strip"
                    style={{ width: msToPx(win.endTime - win.startTime) }}
                    sx={{ position: 'absolute', left: 0, top: 0, willChange: 'transform' }}
                >
                    <HighchartsReact
                        ref={chartRef}
                        highcharts={Highcharts}
                        options={options}
                        updateArgs={UPDATE_ARGS}
                    />
                    {errorDays.map((d) => (
                        <Box
                            key={d.key}
                            component="span"
                            style={{
                                left: msToPx(d.start - win.startTime),
                                width: msToPx(d.end - d.start),
                            }}
                            sx={{
                                position: 'absolute',
                                top: '40%',
                                textAlign: 'center',
                                fontSize: '12px',
                                color: 'text.secondary',
                                pointerEvents: 'none',
                            }}
                        >
                            {LOAD_ERROR_TEXT}
                        </Box>
                    ))}
                </Box>
                <YAxisOverlay range={yRange} />
            </Box>
            <Box display="flex" justifyContent="flex-end" minHeight={30} mt={0.5}>
                {showNow && (
                    <Button
                        size="small"
                        startIcon={<MyLocationIcon />}
                        onClick={() => controllerRef.current?.recenter()}
                    >
                        Now
                    </Button>
                )}
            </Box>
        </Box>
    );
}
