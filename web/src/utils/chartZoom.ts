import { MS_PER_HOUR, PX_PER_HOUR, msToPx, pxToMs } from '@/utils/chartScale';

/** Most zoomed in: the default scale. */
export const MAX_PX_PER_HOUR = PX_PER_HOUR;
/** Most zoomed out: the viewport shows this many hours (7 days). */
export const ZOOM_OUT_SPAN_HOURS = 168;

/** Smallest scale for a viewport: a week fits, never above the maximum. */
export const minPxPerHour = (viewportWidth: number): number =>
    viewportWidth > 0
        ? Math.min(MAX_PX_PER_HOUR, viewportWidth / ZOOM_OUT_SPAN_HOURS)
        : MAX_PX_PER_HOUR;

export const clampScale = (pxPerHour: number, viewportWidth: number): number => {
    if (!Number.isFinite(pxPerHour)) return MAX_PX_PER_HOUR;
    return Math.min(MAX_PX_PER_HOUR, Math.max(minPxPerHour(viewportWidth), pxPerHour));
};

/** The time at viewport x, given the time at the viewport center. */
export const timeAtX = (
    centerTime: number,
    x: number,
    viewportWidth: number,
    pxPerHour: number,
): number => centerTime + pxToMs(x - viewportWidth / 2, pxPerHour);

/** The center time that puts anchorTime at viewport x. */
export const centerForAnchor = (
    anchorTime: number,
    anchorX: number,
    viewportWidth: number,
    pxPerHour: number,
): number => anchorTime - pxToMs(anchorX - viewportWidth / 2, pxPerHour);

/** New center time after a scale change that keeps the time under anchorX fixed. */
export const zoomAround = (
    centerTime: number,
    anchorX: number,
    viewportWidth: number,
    oldPxPerHour: number,
    newPxPerHour: number,
): number =>
    centerForAnchor(
        timeAtX(centerTime, anchorX, viewportWidth, oldPxPerHour),
        anchorX,
        viewportWidth,
        newPxPerHour,
    );

/**
 * Wheel zoom rate per px of deltaY. A trackpad pinch in Chrome/Firefox sends
 * ctrl+wheel with deltaY ≈ -100·ln(pinchScale), so this rate tracks the pinch.
 */
export const WHEEL_ZOOM_K = 0.01;

/** Largest |deltaY| one wheel event counts: caps a mouse notch (≈100 px) at 1.2x. */
export const WHEEL_ZOOM_MAX_DELTA = Math.log(1.2) / WHEEL_ZOOM_K;

/**
 * Scale factor for a wheel deltaY (positive = scroll down = zoom out):
 * proportional for small deltas, at most 1.2x (or 1/1.2x) per event.
 */
export const wheelZoomFactor = (deltaYPx: number): number => {
    const delta = Math.min(WHEEL_ZOOM_MAX_DELTA, Math.max(-WHEEL_ZOOM_MAX_DELTA, deltaYPx));
    return Math.exp(-delta * WHEEL_ZOOM_K);
};

export const MIN_TICK_SPACING_PX = 80;

/** Hour-tick interval that keeps ticks at least 80 px apart, or null for none. */
export const tickIntervalFor = (pxPerHour: number): number | null => {
    if (6 * pxPerHour >= MIN_TICK_SPACING_PX) return 6 * MS_PER_HOUR;
    if (12 * pxPerHour >= MIN_TICK_SPACING_PX) return 12 * MS_PER_HOUR;
    return null;
};

export const SHORT_DAY_LABEL_BELOW_PX = 100;

/** Plain function (not a hook): true when a day is narrower than 100 px. */
export const shortDayLabels = (pxPerHour: number): boolean =>
    msToPx(24 * MS_PER_HOUR, pxPerHour) < SHORT_DAY_LABEL_BELOW_PX;
