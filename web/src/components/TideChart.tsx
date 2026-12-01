'use client';

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Highcharts from 'highcharts';
import HighchartsReact from 'highcharts-react-official';
import { Box, Button, IconButton } from '@mui/material';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import MyLocationIcon from '@mui/icons-material/MyLocation';
import { useTideContext } from '@/context/TideContext';
import { useTideDays } from '@/hooks/useTideDays';
import { useChartPan } from '@/hooks/useChartPan';
import { useElementWidth } from '@/hooks/useElementWidth';
import YAxisOverlay from '@/components/YAxisOverlay';
import MoonRow from '@/components/MoonRow';
import MoonDetails, { MOON_CARD_WIDTH } from '@/components/MoonDetails';
import {
    buildStripOptions,
    CHART_HEIGHT,
    installGapHoverGuard,
    isLoadedTime,
    loadedTimes,
    MOON_ROW_HEIGHT,
    NOW_LINE_ID,
    nowPlotLine,
    VisibleRange,
} from '@/components/tideChartOptions';
import {
    computeYRange,
    MS_PER_DAY,
    msToPx,
    needsRewindow,
    PAN_LIMIT_MS,
    PX_PER_HOUR,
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
    stationNoonOf,
} from '@/utils/tideDays';
import { shortDayLabels } from '@/utils/chartZoom';
import { moonDaysFor } from '@/utils/moonDays';
import { nextApsis } from '@/utils/moon';
import type { PanCallbacks, PanController } from '@/utils/panController';

/** Days loaded beyond each edge of the viewport. */
const PREFETCH_PAD_MS = 2 * MS_PER_DAY;
const PREFETCH_THROTTLE_MS = 200;
const CLOCK_TICK_MS = 60_000;
/** The Now button shows only when now is further than this from the center, in px. */
const SHOW_NOW_THRESHOLD_PX = 15;
/** Chart.update flags: redraw, one-to-one arrays, no animation. */
const UPDATE_ARGS: [boolean, boolean, boolean] = [true, true, false];
const LOAD_ERROR_TEXT = "Couldn't load tides";
const VIEWPORT_LABEL =
    'Tide chart. Drag or use arrow keys to move through time; pinch, ctrl+scroll, or plus and minus keys zoom; Home returns to now.';

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** The station-local day keys at now -/+ the pan limit: the pickable date range. */
const pickableRange = (t: number, offsetAt: (time: number) => number): { min: string; max: string } => ({
    min: dayKeyAt(t - PAN_LIMIT_MS, offsetAt),
    max: dayKeyAt(t + PAN_LIMIT_MS, offsetAt),
});

/** True when now is far enough from the center, on screen, to offer the Now button. */
const nowIsFar = (center: number, now: number, pxPerHour: number): boolean =>
    msToPx(Math.abs(center - now), pxPerHour) > SHOW_NOW_THRESHOLD_PX;

/** Gap between the moon details card and the viewport edges, in px. */
const MOON_CARD_PAD_PX = 4;

/** Re-renders only when its props change (a card opening re-renders the chart). */
const MemoMoonRow = React.memo(MoonRow);

/** The moon details card: the day it shows, and whether a tap pinned it. */
interface MoonCard {
    key: string;
    pinned: boolean;
}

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
 * Zoomable tide chart (15 px/hour by default and at most, down to a week per
 * viewport). A wide Highcharts strip covering the rendered window slides
 * inside a clipped viewport by CSS transform; drag, momentum, wheel, and keys
 * move it without a chart redraw. A zoom gesture (pinch, ctrl/meta wheel,
 * +/- keys) stretches the strip with a CSS scaleX and redraws once, at the
 * new scale, when it settles. Days load in the background as the view nears
 * them; data that arrives mid-zoom is held for that one redraw. A calendar
 * button opens the browser's native date picker and animates to local noon
 * of the chosen day. A row of daily moons sits above the plot; hovering or
 * tapping one opens its details card, which closes on any view movement.
 */
export default function TideChart({ latitude }: { latitude?: number } = {}) {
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
    /** The scale (px/hour) the strip is drawn at; the live scale is controller.scale. */
    const [scale, setScale] = useState(PX_PER_HOUR);
    /** The latest scale asked for, possibly not rendered yet. */
    const scaleRef = useRef(scale);
    /** True from a zoom start to its settle: data and re-windows are held back. */
    const [zooming, setZooming] = useState(false);
    const zoomingRef = useRef(false);
    const versionRef = useRef(version);
    versionRef.current = version;
    /** The data version the strip showed when the zoom began. */
    const frozenVersionRef = useRef(version);
    const [showNow, setShowNow] = useState(false);
    const [now, setNow] = useState(() => Date.now());
    const nowRef = useRef(now);
    nowRef.current = now;

    // The open moon card, mirrored in a ref so closing it from pan callbacks
    // (every frame) costs nothing when no card is open.
    const [moonCard, setMoonCard] = useState<MoonCard | null>(null);
    const moonCardRef = useRef<MoonCard | null>(null);
    const showMoonCard = (next: MoonCard | null) => {
        moonCardRef.current = next;
        setMoonCard(next);
    };
    /** Closes the moon card; a no-op (no render) when none is open. */
    const closeMoon = () => {
        if (moonCardRef.current !== null) showMoonCard(null);
    };
    /** True while the clock tick follows now: the card moves with its moon instead. */
    const followTickRef = useRef(false);
    /**
     * True from a move (not a follow tick) until its settle. Moons slide under
     * a resting mouse then, so their pointerenter must not open hover cards.
     */
    const viewMovingRef = useRef(false);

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
        setShowNow(false);
        setWin(renderWindowFor(Date.now(), offsetAt, widthRef.current));
        // The new controller starts at the default scale. The old one was
        // disposed, which ends a zoom without a settle, so reset here.
        setScale(PX_PER_HOUR);
        scaleRef.current = PX_PER_HOUR;
        setZooming(false);
        zoomingRef.current = false;
        moonCardRef.current = null;
        setMoonCard(null);
        // The old controller was disposed mid-move without a settle.
        viewMovingRef.current = false;
    }

    /** The window the strip is drawn for; the transform must use this one. */
    const committedWinRef = useRef(win);
    /** The latest window asked for, possibly not rendered yet. */
    const requestedWinRef = useRef(win);
    /** The scale the strip is drawn at (committed with the window). */
    const renderedScaleRef = useRef(scale);
    const lastPrefetchRef = useRef(-Infinity);
    const controllerRef = useRef<PanController | null>(null);

    /**
     * The strip's current translate and horizontal stretch (live scale over
     * drawn scale), or null before the controller exists.
     */
    const currentPlacement = useCallback((): { x: number; ratio: number } | null => {
        const controller = controllerRef.current;
        if (!controller) return null;
        const live = controller.scale;
        return {
            x: stripTranslateX(
                committedWinRef.current.startTime,
                controller.center,
                widthRef.current,
                live,
            ),
            ratio: live / renderedScaleRef.current,
        };
    }, []);

    const applyTransform = useCallback(() => {
        const strip = stripRef.current;
        const placement = currentPlacement();
        if (!strip || placement === null) return;
        const { x, ratio } = placement;
        strip.style.transform =
            ratio === 1 ? `translate3d(${x}px,0,0)` : `translate3d(${x}px,0,0) scaleX(${ratio})`;
        // Highcharts caches the container's page position for hover and tap
        // hit-testing and only clears it on reflow (off here), mouseenter or
        // mouseleave, or a parent scroll; a transform changes none of those.
        const pointer = chartRef.current?.chart?.pointer as { chartPosition?: unknown } | undefined;
        if (pointer) delete pointer.chartPosition;
    }, [currentPlacement]);

    const prefetchAround = useCallback(
        (center: number) => {
            const live = controllerRef.current?.scale ?? scaleRef.current;
            const half = pxToMs(widthRef.current, live) / 2 + PREFETCH_PAD_MS;
            ensureRange(center - half, center + half);
        },
        [ensureRange],
    );

    const rewindowIfNeeded = useCallback(
        (center: number) => {
            const pxPerHour = scaleRef.current;
            if (!needsRewindow(requestedWinRef.current, center, widthRef.current, pxPerHour)) {
                return;
            }
            const next = renderWindowFor(center, offsetAt, widthRef.current, pxPerHour);
            if (sameWindow(next, requestedWinRef.current)) return;
            requestedWinRef.current = next;
            setWin(next);
        },
        [offsetAt],
    );

    /**
     * Commits a new scale with the window for it, in one handler so React
     * draws both in one render.
     */
    const commitScale = useCallback(
        (center: number, pxPerHour: number) => {
            scaleRef.current = pxPerHour;
            setScale(pxPerHour);
            const next = renderWindowFor(center, offsetAt, widthRef.current, pxPerHour);
            if (sameWindow(next, requestedWinRef.current)) return;
            requestedWinRef.current = next;
            setWin(next);
        },
        [offsetAt],
    );

    const dateInputRef = useRef<HTMLInputElement | null>(null);

    /** Presets the input to the centered day and the pickable range. */
    const syncDateInput = (): HTMLInputElement | null => {
        const input = dateInputRef.current;
        const controller = controllerRef.current;
        if (!input || !controller) return null;
        const { min, max } = pickableRange(Date.now(), offsetAt);
        input.min = min;
        input.max = max;
        input.value = dayKeyAt(controller.center, offsetAt);
        return input;
    };

    /** Icon button path (keyboard; pointer taps land on the overlaid input). */
    const openDatePicker = () => {
        const input = syncDateInput();
        if (!input) return;
        try {
            input.showPicker();
        } catch {
            input.focus();
            input.click();
        }
    };

    /**
     * A tap or click on the overlaid input. iOS Safari opens its picker
     * natively because the tap is on the input (its showPicker is a silent
     * no-op). Desktop browsers need showPicker, since a click on a date
     * input's text only focuses a field. No click() fallback: this handler
     * already runs inside the input's own click.
     */
    const onDateInputClick = () => {
        try {
            dateInputRef.current?.showPicker();
        } catch {
            // Already focused by the click; nothing more to do.
        }
    };

    const onDatePicked = (event: React.ChangeEvent<HTMLInputElement>) => {
        const value = event.target.value;
        if (!DATE_KEY.test(value)) return;
        const { min, max } = pickableRange(Date.now(), offsetAt);
        if (value < min || value > max) return;
        const target = stationNoonOf(value, offsetAt);
        hideHover();
        prefetchAround(target);
        controllerRef.current?.jumpTo(target);
    };

    const setCursor = (cursor: string) => {
        if (viewportRef.current) viewportRef.current.style.cursor = cursor;
    };

    /** Hides the tide tooltip and crosshair, leaving any moon card open. */
    const hideChartHover = useCallback(() => {
        const chart = chartRef.current?.chart;
        if (!chart) return;
        chart.tooltip.hide(0);
        chart.xAxis[0]?.removePlotLine('custom-crosshair');
    }, []);

    const hideHover = () => {
        closeMoon();
        hideChartHover();
    };

    /**
     * Commits any pending zoom: the new scale with its window (or a re-window
     * at the current scale), and ends the hold on data. One React render.
     */
    const commitView = (controller: PanController) => {
        if (controller.scale !== scaleRef.current) {
            commitScale(controller.center, controller.scale);
        } else {
            rewindowIfNeeded(controller.center);
        }
        if (zoomingRef.current) {
            zoomingRef.current = false;
            setZooming(false);
        }
    };

    // Callbacks read the current controller through the ref: a disposed one
    // (after a station change) may still emit a final settle.
    const callbacks: PanCallbacks = {
        onMove: () => {
            const controller = controllerRef.current;
            if (!controller) return;
            if (!followTickRef.current) {
                viewMovingRef.current = true;
                closeMoon();
            }
            applyTransform();
            const t = Date.now();
            // A glide prefetches around its predicted stop (onGlideTarget) instead.
            if (!controller.isGliding() && t - lastPrefetchRef.current >= PREFETCH_THROTTLE_MS) {
                lastPrefetchRef.current = t;
                prefetchAround(controller.center);
            }
            // A zoom re-windows once, at its settle.
            if (!controller.isZooming()) rewindowIfNeeded(controller.center);
        },
        onSettle: () => {
            viewMovingRef.current = false;
            const controller = controllerRef.current;
            if (!controller) return;
            setCursor('');
            prefetchAround(controller.center);
            commitView(controller);
            setShowNow(nowIsFar(controller.center, Date.now(), controller.scale));
        },
        onGlideTarget: (stop) => {
            setCursor('');
            prefetchAround(stop);
        },
        onDragStart: () => {
            setCursor('grabbing');
            hideHover();
            // A drag can cut a wheel zoom short before its settle: commit it
            // now, so the drag re-windows at the new scale with held data.
            const controller = controllerRef.current;
            if (controller && (zoomingRef.current || controller.scale !== scaleRef.current)) {
                commitView(controller);
            }
        },
        onFollowingChange: () => {},
        // May fire again before a settle (a pinch taking over a wheel zoom):
        // freeze the data version only on the first call.
        onZoomStart: () => {
            hideHover();
            if (zoomingRef.current) return;
            zoomingRef.current = true;
            frozenVersionRef.current = versionRef.current;
            setZooming(true);
        },
    };
    const { controller } = useChartPan(viewportRef, station, callbacks);
    controllerRef.current = controller;

    // Mid-zoom renders show the data the zoom started with; the settle render
    // picks up everything that arrived.
    const viewVersion = zooming ? frozenVersionRef.current : version;

    // The y-range only grows for a station, starting from the seed range (so
    // the first render, and the first after a station change, can draw). It
    // is derived in the same render as the data it covers, so new data and a
    // grown range reach the chart in one update; unchanged, it keeps its
    // identity, so the options do too.
    const grownYRangeRef = useRef<{ station: string | null; range: YRange | null } | null>(null);
    const yRange = useMemo(() => {
        // Read only as a dependency: the cache (heightExtent) changed, or is held mid-zoom.
        void viewVersion;
        const held = grownYRangeRef.current;
        const prev = held && held.station === station && held.range ? held.range : seedYRange;
        const extent = heightExtent();
        const grown = computeYRange(prev, extent ? [extent.min, extent.max] : []);
        const range =
            prev && grown && prev.min === grown.min && prev.max === grown.max ? prev : grown;
        grownYRangeRef.current = { station, range };
        return range;
    }, [viewVersion, heightExtent, seedYRange, station]);
    const ready = tideData !== null && yRange !== null;

    // A new drawn scale moves every moon: close the card.
    useEffect(() => {
        if (moonCardRef.current === null) return;
        moonCardRef.current = null;
        setMoonCard(null);
    }, [scale]);

    // The controller clamps its scale to the viewport. When it changes the
    // scale while idle it settles (which commits); during a press it does
    // not, so commit here too. A zoom commits at its own settle.
    useLayoutEffect(() => {
        if (width <= 0) return;
        controller.setViewportWidth(width);
        if (!controller.isZooming() && controller.scale !== scaleRef.current) {
            commitScale(controller.center, controller.scale);
        }
    }, [controller, width, commitScale]);

    // A new controller emits nothing when created, and a redraw for a new
    // window, width, or scale moves the strip's origin: place the strip from
    // the controller's center before paint, so the view never jumps.
    useLayoutEffect(() => {
        committedWinRef.current = win;
        requestedWinRef.current = win;
        renderedScaleRef.current = scale;
        applyTransform();
        // A wider viewport may need a wider window (a zoom re-windows at its settle).
        if (!controller.isZooming()) rewindowIfNeeded(controller.center);
    }, [win, width, scale, controller, ready, applyTransform, rewindowIfNeeded]);

    // Load the days around the starting view (and again for a new station).
    useEffect(() => {
        prefetchAround(controller.center);
    }, [controller, width, prefetchAround]);

    useEffect(() => {
        const timer = setInterval(() => {
            const t = Date.now();
            setNow(t);
            const controller = controllerRef.current;
            if (!controller) return;
            // The tick re-renders (setNow), which re-places an open card.
            followTickRef.current = true;
            try {
                controller.followTo(t);
            } finally {
                followTickRef.current = false;
            }
            // A still, non-following view drifts away from now as time passes.
            if (!controller.isDragging() && !controller.isGliding() && !controller.isZooming()) {
                setShowNow(nowIsFar(controller.center, t, controller.scale));
            }
        }, CLOCK_TICK_MS);
        return () => clearInterval(timer);
    }, []);

    // `viewVersion` stands in for the cache contents, which offsetAt reads.
    const days = useMemo<WindowDay[]>(() => {
        // Read only as a dependency: recompute when the (held) cache contents change.
        void viewVersion;
        const keys = dayKeysBetween(
            dayKeyAt(win.startTime, offsetAt),
            dayKeyAt(win.endTime - 1, offsetAt),
        );
        return keys.map((key) => ({
            key,
            start: stationMidnightOf(key, offsetAt),
            end: stationMidnightOf(addDays(key, 1), offsetAt),
        }));
    }, [win, offsetAt, viewVersion]);
    // One moon per drawn day, at station noon (`days` already tracks the held data version).
    const moonDays = useMemo(() => moonDaysFor(days, offsetAt), [days, offsetAt]);
    const southern = (latitude ?? 0) < 0;
    const short = shortDayLabels(scale);
    // Mouse hover opens an unpinned card; a pinned (tapped) card ignores hover.
    // While the view moves, moons slide under a resting cursor: their enters
    // are ignored (a leave still closes an unpinned card).
    const onMoonHover = useCallback(
        (key: string | null) => {
            if (moonCardRef.current?.pinned) return;
            if (key !== null && viewMovingRef.current) return;
            const next = key === null ? null : { key, pinned: false };
            if (next === null && moonCardRef.current === null) return;
            if (next !== null) hideChartHover();
            moonCardRef.current = next;
            setMoonCard(next);
        },
        [hideChartHover],
    );
    // A tap pins its moon's card, or closes it when that card is already pinned.
    const onMoonTap = useCallback(
        (key: string) => {
            const open = moonCardRef.current;
            const next = open?.pinned && open.key === key ? null : { key, pinned: true };
            if (next !== null) hideChartHover();
            moonCardRef.current = next;
            setMoonCard(next);
        },
        [hideChartHover],
    );
    const onViewportPointerDown = (e: React.PointerEvent) => {
        if (!(e.target as Element).closest('[data-moon-key]')) closeMoon();
    };

    // Every chunk arrival bumps `version`, but the chart redraws only when
    // what it shows changed: same-content values keep their identity, so
    // options (and HighchartsReact, which is memo'd) stay put.
    const starts = days.map((d) => d.start);
    const dayStarts = useStableValue(starts, starts.join(','));
    const freshData = useMemo(() => {
        // Read only as a dependency: pointsBetween reads the cache, frozen mid-zoom.
        void viewVersion;
        return pointsBetween(win.startTime, win.endTime);
    }, [viewVersion, win, pointsBetween]);
    const data = useStableValue(
        freshData,
        `${win.startTime}:${win.endTime}:${dataSignature(freshData)}`,
    );

    // The tooltip stays suppressed while dragging or zooming (passed to
    // buildStripOptions as its `isDragging` input).
    const hoverSuppressed = useCallback(() => {
        const controller = controllerRef.current;
        return controller ? controller.isDragging() || controller.isZooming() : false;
    }, []);
    // Read live by the tooltip positioner: the strip moves by transform
    // without rebuilding the options. Visible strip x is
    // [-translateX / ratio, (width - translateX) / ratio].
    const visibleRange = useCallback((): VisibleRange => {
        const { x, ratio } = currentPlacement() ?? { x: 0, ratio: 1 };
        return { left: -x / ratio, right: (widthRef.current - x) / ratio };
    }, [currentPlacement]);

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
                      isDragging: hoverSuppressed,
                      visibleRange,
                      pointerTime,
                      pxPerHour: scale,
                  })
                : null,
        [data, win, yRange, offsetAt, dayStarts, hoverSuppressed, visibleRange, pointerTime, scale],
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

    // The card sits under its moon in the viewport, clamped inside it. The
    // moon's viewport x is the strip's translate plus its strip x, stretched
    // by any live zoom: width/2 + (noon - center) at the live scale. Computed
    // from the controller so it matches the transform committed after render.
    const cardDay = moonCard ? moonDays.find((d) => d.key === moonCard.key) ?? null : null;
    // On a viewport narrower than the card plus padding, the card shrinks to fit.
    const cardWidth = Math.max(0, Math.min(MOON_CARD_WIDTH, width - 2 * MOON_CARD_PAD_PX));
    let cardLeft = 0;
    if (cardDay) {
        const moonX = width / 2 + msToPx(cardDay.noon - controller.center, controller.scale);
        const maxLeft = width - cardWidth - MOON_CARD_PAD_PX;
        cardLeft = Math.max(MOON_CARD_PAD_PX, Math.min(maxLeft, moonX - cardWidth / 2));
    }

    return (
        <Box width="100%">
            <Box
                ref={setViewport}
                data-testid="tide-viewport"
                tabIndex={0}
                role="region"
                aria-label={VIEWPORT_LABEL}
                onPointerDown={onViewportPointerDown}
                sx={{
                    position: 'relative',
                    overflow: 'hidden',
                    height: CHART_HEIGHT,
                    touchAction: 'pan-y',
                    cursor: 'grab',
                    userSelect: 'none',
                    WebkitUserSelect: 'none',
                }}
            >
                <Box
                    ref={stripRef}
                    data-testid="tide-strip"
                    style={{ width: msToPx(win.endTime - win.startTime, scale) }}
                    sx={{
                        position: 'absolute',
                        left: 0,
                        top: 0,
                        willChange: 'transform',
                        transformOrigin: '0 0',
                    }}
                >
                    <HighchartsReact
                        ref={chartRef}
                        highcharts={Highcharts}
                        options={options}
                        updateArgs={UPDATE_ARGS}
                    />
                    <MemoMoonRow
                        days={moonDays}
                        windowStart={win.startTime}
                        pxPerHour={scale}
                        width={msToPx(win.endTime - win.startTime, scale)}
                        short={short}
                        southern={southern}
                        offsetAt={offsetAt}
                        onHover={onMoonHover}
                        onTap={onMoonTap}
                    />
                    {errorDays.map((d) => (
                        <Box
                            key={d.key}
                            component="span"
                            style={{
                                left: msToPx(d.start - win.startTime, scale),
                                width: msToPx(d.end - d.start, scale),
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
                {cardDay && (
                    <MoonDetails
                        day={cardDay}
                        next={nextApsis(cardDay.ref)}
                        offsetAt={offsetAt}
                        left={cardLeft}
                        top={MOON_ROW_HEIGHT + MOON_CARD_PAD_PX}
                        width={cardWidth}
                    />
                )}
            </Box>
            <Box display="flex" justifyContent="flex-end" alignItems="center" minHeight={30} mt={0.5}>
                {showNow && (
                    <Button
                        size="small"
                        startIcon={<MyLocationIcon />}
                        onClick={() => controllerRef.current?.recenter()}
                    >
                        Now
                    </Button>
                )}
                <Box sx={{ position: 'relative', display: 'inline-flex', overflow: 'hidden' }}>
                    <IconButton size="small" aria-label="Jump to date" onClick={openDatePicker}>
                        <CalendarMonthIcon />
                    </IconButton>
                    {/*
                     * Transparent native input laid over the icon. iOS Safari
                     * ignores showPicker() and only opens its picker when the
                     * tap lands on the input itself. The button underneath
                     * stays for keyboard use.
                     */}
                    <input
                        ref={dateInputRef}
                        type="date"
                        data-testid="tide-date-input"
                        tabIndex={-1}
                        aria-label="Date to jump to"
                        onChange={onDatePicked}
                        onPointerDown={syncDateInput}
                        onClick={onDateInputClick}
                        style={{
                            position: 'absolute',
                            inset: 0,
                            width: '100%',
                            height: '100%',
                            margin: 0,
                            padding: 0,
                            border: 0,
                            opacity: 0,
                            cursor: 'pointer',
                            // iOS sizes date inputs by their content; keep it on the icon.
                            appearance: 'none',
                            WebkitAppearance: 'none',
                            // 16px: iOS Safari zooms the page when focusing an input under 16px.
                            fontSize: 16,
                        }}
                    />
                </Box>
            </Box>
        </Box>
    );
}
