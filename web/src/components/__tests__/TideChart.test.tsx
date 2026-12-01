import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ApolloClient, ApolloProvider } from '@apollo/client';
import TideChart from '../TideChart';
import { MS_PER_DAY, msToPx, pxToMs, stripTranslateX } from '@/utils/chartScale';
import { WHEEL_SETTLE_MS } from '@/utils/panController';
import { TideData } from '@/context/TideContext';
import { GAUGE_WIDTH, MOON_CARD_WIDTH } from '../MoonDetails';
import { moonLitPath } from '../MoonIcon';
import { MOON_CY } from '../MoonRow';
import { MOON_ROW_HEIGHT } from '../tideChartOptions';
import { moonDaysFor } from '@/utils/moonDays';

/* eslint-disable @typescript-eslint/no-explicit-any */
// `renders` counts chart updates: the real HighchartsReact is memo'd and calls
// chart.update on each render, so the mock is memo'd too.
const mockCapture: { options: any; mounts: number; renders: number } = {
    options: null,
    mounts: 0,
    renders: 0,
};
const mockChart = {
    tooltip: { hide: jest.fn() },
    xAxis: [{ removePlotLine: jest.fn(), addPlotLine: jest.fn() }],
    pointer: {} as { chartPosition?: unknown },
};
let mockTideData: TideData | null = null;

jest.mock('highcharts-react-official', () => {
    const R = jest.requireActual('react');
    return {
        __esModule: true,
        default: R.memo(R.forwardRef((props: { options: unknown }, ref: unknown) => {
            mockCapture.options = props.options;
            mockCapture.renders++;
            R.useImperativeHandle(ref, () => ({ chart: mockChart }));
            R.useEffect(() => {
                mockCapture.mounts++;
            }, []);
            return R.createElement('div', { 'data-testid': 'hc' });
        })),
    };
});

jest.mock('@/context/TideContext', () => ({
    ...jest.requireActual('@/context/TideContext'),
    useTideContext: () => ({
        tideData: mockTideData,
        loading: false,
        error: null,
        fetchTideData: jest.fn(),
    }),
}));

// Records ensureRange calls; the wrapper keeps the hook's stable identity.
const mockEnsureCalls: Array<[number, number]> = [];
/** The real (unwrapped) ensureRange from the latest render. */
const mockDays: { ensureRange: ((a: number, b: number) => void) | null } = { ensureRange: null };
const mockWrapped = new WeakMap<object, (a: number, b: number) => void>();
jest.mock('@/hooks/useTideDays', () => {
    const actual = jest.requireActual('@/hooks/useTideDays');
    return {
        ...actual,
        useTideDays: (...args: unknown[]) => {
            const days = actual.useTideDays(...args);
            mockDays.ensureRange = days.ensureRange;
            let wrapped = mockWrapped.get(days.ensureRange);
            if (!wrapped) {
                wrapped = (a: number, b: number) => {
                    mockEnsureCalls.push([a, b]);
                    days.ensureRange(a, b);
                };
                mockWrapped.set(days.ensureRange, wrapped);
            }
            return { ...days, ensureRange: wrapped };
        },
    };
});

// jsdom has no PointerEvent.
class FakePointerEvent extends MouseEvent {
    pointerId: number;
    isPrimary: boolean;
    pointerType: string;
    constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 1;
        this.isPrimary = init.isPrimary ?? true;
        this.pointerType = init.pointerType ?? 'mouse';
    }
}

const ts = (iso: string) => new Date(iso).getTime();
const HOUR = 3_600_000;
const NOW = ts('2027-06-10T12:00:00Z');
const wall = (t: number) => new Date(t).toISOString().slice(0, 19);

// Stations at UTC offset 0, so wall clock equals UTC. Station B has a much
// smaller tide range than station A.
const heightFor = (station: string, t: number) =>
    station === 'A' ? 5 + 4 * Math.sin(t / (2 * HOUR)) : 2 + 0.5 * Math.sin(t / (2 * HOUR));

const pointsFor = (station: string, from: number, to: number, inclusive = true) => {
    const out = [];
    for (let t = from; inclusive ? t <= to : t < to; t += HOUR / 2) {
        out.push({ timestamp: t, localTime: wall(t), height: heightFor(station, t) });
    }
    return out;
};

const makeSeed = (station: string): TideData => ({
    timestamp: NOW,
    localTime: wall(NOW),
    waterLevel: 5,
    predictedLevel: 5,
    nearestStation: station,
    location: 'X',
    stationDistance: 0,
    tideType: 'RISING',
    calculationMethod: 'NOAA',
    predictions: pointsFor(station, NOW - MS_PER_DAY, NOW + MS_PER_DAY),
    extremes: [],
    timeZoneOffsetSeconds: 0,
});

type Vars = { stationId: string; startDateTime: string; endDateTime: string };

const responseFor = (vars: Vars) => ({
    data: {
        tides: {
            ...makeSeed(vars.stationId),
            predictions: pointsFor(
                vars.stationId,
                ts(vars.startDateTime + 'Z'),
                ts(vars.endDateTime + 'Z'),
                false,
            ),
        },
    },
});

const transformX = (): number => {
    const m = /translate3d\((-?[\d.e+-]+)px/.exec(screen.getByTestId('tide-strip').style.transform);
    if (!m) throw new Error(`no transform: ${screen.getByTestId('tide-strip').style.transform}`);
    return Number(m[1]);
};

const flush = () => act(async () => {});

describe('TideChart', () => {
    const originalPointerEvent = window.PointerEvent;
    let query: jest.Mock;
    let client: ApolloClient<unknown>;

    const ui = () => (
        <ApolloProvider client={client}>
            <TideChart />
        </ApolloProvider>
    );

    beforeAll(() => {
        (window as unknown as { PointerEvent: unknown }).PointerEvent = FakePointerEvent;
    });
    afterAll(() => {
        (window as unknown as { PointerEvent: unknown }).PointerEvent = originalPointerEvent;
    });

    beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(NOW);
        jest.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(300);
        mockCapture.options = null;
        mockCapture.mounts = 0;
        mockCapture.renders = 0;
        mockEnsureCalls.length = 0;
        mockChart.tooltip.hide.mockClear();
        mockChart.xAxis[0].removePlotLine.mockClear();
        mockChart.xAxis[0].addPlotLine.mockClear();
        delete mockChart.pointer.chartPosition;
        mockTideData = makeSeed('A');
        query = jest.fn((opts: { variables: Vars }) => Promise.resolve(responseFor(opts.variables)));
        client = { query } as unknown as ApolloClient<unknown>;
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('strip width is 15 px/hour over a ~7-day window aligned to station midnights', async () => {
        render(ui());
        await flush();
        const { chart, xAxis } = mockCapture.options;
        const span = xAxis.max - xAxis.min;
        expect(chart.width).toBe(msToPx(span));
        expect([7, 8]).toContain(span / MS_PER_DAY);
        // UTC-offset station: midnights are whole UTC days.
        expect(xAxis.min % MS_PER_DAY).toBe(0);
        expect(xAxis.max % MS_PER_DAY).toBe(0);
        expect(screen.getByTestId('tide-strip').style.width).toBe(`${msToPx(span)}px`);
    });

    it('centers now in the viewport', async () => {
        render(ui());
        await flush();
        const start = mockCapture.options.xAxis.min;
        expect(transformX()).toBeCloseTo(stripTranslateX(start, NOW, 300));
    });

    it('marks the viewport as a focusable, draggable region', async () => {
        render(ui());
        await flush();
        const vp = screen.getByRole('region', { name: /Tide chart/ });
        expect(vp).toBe(screen.getByTestId('tide-viewport'));
        expect(vp.getAttribute('tabindex')).toBe('0');
        expect(vp.getAttribute('aria-label')).toBe(
            'Tide chart. Drag or use arrow keys to move through time; pinch, ctrl+scroll, or plus and minus keys zoom; Home returns to now.',
        );
    });

    it('horizontal wheel pans the strip and calls preventDefault; vertical wheel does not', async () => {
        render(ui());
        await flush();
        const vp = screen.getByTestId('tide-viewport');
        const x0 = transformX();

        const verticalNotPrevented = fireEvent.wheel(vp, { deltaX: 0, deltaY: 60 });
        expect(verticalNotPrevented).toBe(true);
        expect(transformX()).toBeCloseTo(x0);

        // Consumed for zoom.
        const ctrlZoomNotPrevented = fireEvent.wheel(vp, { deltaX: 60, deltaY: 0, ctrlKey: true });
        expect(ctrlZoomNotPrevented).toBe(false);
        expect(transformX()).toBeCloseTo(x0);

        const horizontalNotPrevented = fireEvent.wheel(vp, { deltaX: 60, deltaY: 0 });
        expect(horizontalNotPrevented).toBe(false);
        expect(transformX()).toBeCloseTo(x0 - 60);
    });

    it('ArrowRight then settle shows the Now button; clicking it hides it after the animation', async () => {
        render(ui());
        await flush();
        expect(screen.queryByRole('button', { name: 'Now' })).toBeNull();

        const vp = screen.getByTestId('tide-viewport');
        const x0 = transformX();
        fireEvent.keyDown(vp, { key: 'ArrowRight' });
        act(() => {
            jest.advanceTimersByTime(400);
        });
        // Three hours later is 45 px further left.
        expect(transformX()).toBeCloseTo(x0 - 45);
        const button = screen.getByRole('button', { name: 'Now' });

        fireEvent.click(button);
        // Still visible while the recenter animation runs.
        expect(screen.getByRole('button', { name: 'Now' })).toBeInTheDocument();
        act(() => {
            jest.advanceTimersByTime(600);
        });
        expect(screen.queryByRole('button', { name: 'Now' })).toBeNull();
        expect(transformX()).toBeCloseTo(x0);
    });

    it('pointer drag moves the strip and hides the tooltip and crosshair', async () => {
        render(ui());
        await flush();
        const vp = screen.getByTestId('tide-viewport');
        const x0 = transformX();

        fireEvent.pointerDown(vp, { clientX: 200, buttons: 1, pointerId: 1 });
        fireEvent.pointerMove(vp, { clientX: 260, buttons: 1, pointerId: 1 });
        expect(transformX()).toBeCloseTo(x0 + 60);
        expect(mockChart.tooltip.hide).toHaveBeenCalledWith(0);
        expect(mockChart.xAxis[0].removePlotLine).toHaveBeenCalledWith('custom-crosshair');
        expect(vp.style.cursor).toBe('grabbing');

        fireEvent.pointerUp(vp, { clientX: 260, buttons: 0, pointerId: 1 });
        expect(vp.style.cursor).toBe('');
        expect(transformX()).toBeCloseTo(x0 + 60);
    });

    it('a flick prefetches around the predicted stop, not on glide frames', async () => {
        render(ui());
        await flush();
        const vp = screen.getByTestId('tide-viewport');
        const x0 = transformX();
        const centerOf = ([a, b]: [number, number]) => (a + b) / 2;

        fireEvent.pointerDown(vp, { clientX: 300, buttons: 1, pointerId: 1 });
        for (const x of [330, 360]) {
            act(() => {
                jest.advanceTimersByTime(16);
            });
            fireEvent.pointerMove(vp, { clientX: x, buttons: 1, pointerId: 1 });
        }
        act(() => {
            jest.advanceTimersByTime(16);
        });
        mockEnsureCalls.length = 0;
        fireEvent.pointerUp(vp, { clientX: 390, buttons: 0, pointerId: 1 });

        // Moving right goes back in time: one prefetch, around a stop in the past.
        expect(mockEnsureCalls).toHaveLength(1);
        const stop = centerOf(mockEnsureCalls[0]);
        expect(stop).toBeLessThan(NOW - 24 * HOUR);
        expect(vp.style.cursor).toBe('');

        // Mid-glide frames (past the 200 ms throttle) fetch nothing more.
        act(() => {
            jest.advanceTimersByTime(300);
        });
        expect(transformX()).toBeGreaterThan(x0 + 90);
        expect(mockEnsureCalls).toHaveLength(1);

        // Settling prefetches once more, around where the glide stopped.
        act(() => {
            jest.advanceTimersByTime(5000);
        });
        expect(mockEnsureCalls).toHaveLength(2);
        expect(Math.abs(centerOf(mockEnsureCalls[1]) - stop)).toBeLessThan(HOUR);
        expect(screen.getByRole('button', { name: 'Now' })).toBeInTheDocument();
        await flush();
    });

    it('tooltip formatter is suppressed while dragging', async () => {
        render(ui());
        await flush();
        const vp = screen.getByTestId('tide-viewport');
        const formatter = mockCapture.options.tooltip.formatter;
        const point = { x: NOW, y: 5 };
        expect(formatter.call(point)).not.toBe(false);
        fireEvent.pointerDown(vp, { clientX: 200, buttons: 1, pointerId: 1 });
        fireEvent.pointerMove(vp, { clientX: 260, buttons: 1, pointerId: 1 });
        expect(mockCapture.options.tooltip.formatter.call(point)).toBe(false);
        fireEvent.pointerUp(vp, { clientX: 260, buttons: 0, pointerId: 1 });
    });

    it('hovering an unloaded gap shows no tooltip; loaded data still does', async () => {
        // A minimal container, pointer, and axis for the gap guard: chart x is
        // the time itself here.
        const chart = mockChart as any;
        const container = document.createElement('div');
        chart.container = container;
        chart.pointer.normalize = (e: MouseEvent) => ({ chartX: e.pageX });
        chart.pointer.reset = jest.fn();
        chart.xAxis[0].toValue = (x: number) => x;
        const hover = (t: number) => {
            const e = new MouseEvent('mousemove', { bubbles: true });
            Object.defineProperty(e, 'pageX', { value: t });
            container.dispatchEvent(e);
        };
        const tooltip = () => mockCapture.options.tooltip.formatter.call({ x: NOW, y: 5 });
        try {
            render(ui());
            await flush();
            hover(NOW + HOUR / 4);
            expect(tooltip()).not.toBe(false);
            expect(chart.pointer.reset).not.toHaveBeenCalled();

            // Far past the rendered window: nothing is loaded there.
            hover(NOW + 60 * MS_PER_DAY);
            expect(tooltip()).toBe(false);
            expect(chart.pointer.reset).toHaveBeenCalledWith(false, 0);
            expect(mockChart.xAxis[0].removePlotLine).toHaveBeenCalledWith('custom-crosshair');

            hover(NOW);
            expect(tooltip()).not.toBe(false);
        } finally {
            delete chart.container;
            delete chart.pointer.normalize;
            delete chart.pointer.reset;
            delete chart.xAxis[0].toValue;
        }
    });

    it('chart stays mounted when context tideData changes', async () => {
        const { rerender } = render(ui());
        await flush();
        const hc = screen.getByTestId('hc');
        expect(mockCapture.mounts).toBe(1);

        mockTideData = { ...makeSeed('A'), waterLevel: 6 };
        rerender(ui());
        await flush();
        expect(screen.getByTestId('hc')).toBe(hc);
        expect(mockCapture.mounts).toBe(1);
    });

    it('station change recenters and resets y-range', async () => {
        const { rerender } = render(ui());
        await flush();
        const rangeA = { ...mockCapture.options.yAxis };
        const vp = screen.getByTestId('tide-viewport');

        // Move away from now so a recenter is visible.
        fireEvent.wheel(vp, { deltaX: 600, deltaY: 0 });
        act(() => {
            jest.advanceTimersByTime(200);
        });
        await flush();
        expect(screen.getByRole('button', { name: 'Now' })).toBeInTheDocument();
        const callsBefore = query.mock.calls.length;

        mockTideData = makeSeed('B');
        rerender(ui());
        await flush();

        const start = mockCapture.options.xAxis.min;
        expect(transformX()).toBeCloseTo(stripTranslateX(start, NOW, 300));
        expect(screen.queryByRole('button', { name: 'Now' })).toBeNull();

        const yB = mockCapture.options.yAxis;
        // Station B's range is much smaller; it was reset, not expanded from A's.
        expect(yB.max - yB.min).toBeLessThan(rangeA.max - rangeA.min);
        expect(yB.min).toBeGreaterThan(rangeA.min);

        // New fetches go to station B only, through ensureRange (chunked days, no-cache).
        const newCalls = query.mock.calls.slice(callsBefore);
        expect(newCalls.length).toBeGreaterThan(0);
        for (const [opts] of newCalls) {
            expect(opts.variables.stationId).toBe('B');
            expect(opts.fetchPolicy).toBe('no-cache');
            expect(opts.variables.startDateTime).toMatch(/T00:00:00$/);
        }
    });

    it('renders the y-axis overlay labels from the fixed range', async () => {
        render(ui());
        await flush();
        const ticks: number[] = mockCapture.options.yAxis.tickPositions;
        const labels = screen.getAllByTestId('y-axis-label');
        expect(labels.map((l) => l.textContent)).toEqual(
            ticks.map((v, i) => (i === ticks.length - 1 ? `${v} ft` : String(v))),
        );
        const top = labels[labels.length - 1];
        expect(top.textContent).toMatch(/ ft$/);
        // Labels are placed at the plot y of their value, highest value nearest the top.
        expect(parseFloat(top.style.top)).toBeLessThan(parseFloat(labels[0].style.top));
        expect(screen.getByTestId('y-axis-overlay')).toHaveStyle({ pointerEvents: 'none' });
    });

    it('shows "Couldn\'t load tides" for an errored day', async () => {
        const failFrom = ts('2027-06-18T00:00:00Z');
        query.mockImplementation((opts: { variables: Vars }) =>
            ts(opts.variables.endDateTime + 'Z') > failFrom
                ? Promise.reject(new Error('boom'))
                : Promise.resolve(responseFor(opts.variables)),
        );
        render(ui());
        await flush();
        expect(screen.queryByText("Couldn't load tides")).toBeNull();

        const vp = screen.getByTestId('tide-viewport');
        // Ten days ahead: 240 hours at 15 px/hour.
        fireEvent.wheel(vp, { deltaX: 240 * 15, deltaY: 0 });
        act(() => {
            jest.advanceTimersByTime(200);
        });
        await flush();

        const captions = screen.getAllByText("Couldn't load tides");
        expect(captions.length).toBeGreaterThan(0);
        const start = mockCapture.options.xAxis.min;
        for (const caption of captions) {
            // Each caption sits at its station-midnight x inside the strip.
            const days = parseFloat((caption as HTMLElement).style.left) / msToPx(MS_PER_DAY);
            expect(days % 1).toBeCloseTo(0);
            expect(start + days * MS_PER_DAY).toBeGreaterThanOrEqual(failFrom);
            expect(screen.getByTestId('tide-strip')).toContainElement(caption as HTMLElement);
        }
    });

    it('follows now each minute and moves the now line', async () => {
        render(ui());
        await flush();
        const x0 = transformX();
        const options = mockCapture.options;
        const renders = mockCapture.renders;
        act(() => {
            jest.advanceTimersByTime(60_000);
        });
        await flush();
        // The tick moves only the Now plot line: no options rebuild, no chart.update.
        expect(mockCapture.options).toBe(options);
        expect(mockCapture.renders).toBe(renders);
        const axis = mockChart.xAxis[0];
        expect(axis.removePlotLine).toHaveBeenCalledWith('now-line');
        expect(axis.addPlotLine).toHaveBeenLastCalledWith(
            expect.objectContaining({ id: 'now-line', value: NOW + 60_000 }),
        );
        // Same line as the initial options draw, only at the new time.
        expect(axis.addPlotLine.mock.lastCall[0]).toEqual({
            ...options.xAxis.plotLines[0],
            value: NOW + 60_000,
        });
        // Following: the strip moved one minute (0.25 px) left so now stays centered.
        expect(transformX()).toBeCloseTo(x0 - 0.25);
    });

    it('an options rebuild after a tick keeps the now line at the current time', async () => {
        render(ui());
        await flush();
        act(() => {
            jest.advanceTimersByTime(60_000);
        });
        await flush();
        const options = mockCapture.options;
        mockChart.xAxis[0].addPlotLine.mockClear();

        // Four days ahead forces a re-window, so the options are rebuilt.
        fireEvent.wheel(screen.getByTestId('tide-viewport'), { deltaX: 96 * 15, deltaY: 0 });
        await flush();
        expect(mockCapture.options).not.toBe(options);
        const line = mockCapture.options.xAxis.plotLines.find((l: any) => l.id === 'now-line');
        expect(line.value).toBe(NOW + 60_000);
        expect(mockChart.xAxis[0].addPlotLine).toHaveBeenLastCalledWith(
            expect.objectContaining({ id: 'now-line', value: NOW + 60_000 }),
        );
    });

    it('keeps the tooltip inside the visible viewport, following the strip', async () => {
        render(ui());
        await flush();
        const ctx = { chart: { plotLeft: 0, plotTop: 16, get: () => undefined } };
        const t = NOW + HOUR / 4; // not on a fetched point, so no extreme lookup matters
        const position = (plotX: number) =>
            mockCapture.options.tooltip.positioner.call(ctx, 80, 40, { x: t, plotX, plotY: 100 });

        // Visible chart x runs from -translateX to -translateX + 300.
        let left = -transformX();
        expect(position(left + 2).x).toBe(left + 4);
        expect(position(left + 298).x).toBe(left + 300 - 80 - 4);

        fireEvent.wheel(screen.getByTestId('tide-viewport'), { deltaX: 40, deltaY: 0 });
        await flush();
        left = -transformX();
        expect(position(left + 2).x).toBeCloseTo(left + 4);
    });

    it('clears the cached chart position whenever the strip moves', async () => {
        // Highcharts caches the container's page position for hover and tap
        // hit-testing; a CSS transform does not invalidate it.
        render(ui());
        await flush();
        const vp = screen.getByTestId('tide-viewport');
        const cached = () => 'chartPosition' in mockChart.pointer;
        const stale = { left: 0, top: 0, scaleX: 1, scaleY: 1 };

        mockChart.pointer.chartPosition = stale;
        fireEvent.wheel(vp, { deltaX: 60, deltaY: 0 });
        expect(cached()).toBe(false);

        mockChart.pointer.chartPosition = stale;
        fireEvent.keyDown(vp, { key: 'ArrowRight' });
        act(() => {
            jest.advanceTimersByTime(400);
        });
        expect(cached()).toBe(false);

        mockChart.pointer.chartPosition = stale;
        fireEvent.pointerDown(vp, { clientX: 200, buttons: 1, pointerId: 1 });
        fireEvent.pointerMove(vp, { clientX: 260, buttons: 1, pointerId: 1 });
        expect(cached()).toBe(false);
        fireEvent.pointerUp(vp, { clientX: 260, buttons: 0, pointerId: 1 });
        await flush();
    });

    it('lets the page scroll vertically; the chart takes pinch', async () => {
        render(ui());
        await flush();
        // jsdom's CSSStyleDeclaration drops touch-action, so read the emotion rule.
        const vp = screen.getByTestId('tide-viewport');
        const rules = Array.from(document.styleSheets)
            .flatMap((sheet) => Array.from(sheet.cssRules))
            .filter((r): r is CSSStyleRule => 'selectorText' in r)
            .filter((r) => Array.from(vp.classList).some((cls) => r.selectorText === `.${cls}`));
        const touchActions = rules.map((r) => r.style.getPropertyValue('touch-action'));
        expect(touchActions).toContain('pan-y');
        expect(touchActions).not.toContain('pan-y pinch-zoom');
    });

    it('shows the strip in the very first commit, and in the first commit after a station change', async () => {
        // Layout effects run in the commit, before passive effects can set state.
        const commits: boolean[] = [];
        const Probe = () => {
            React.useLayoutEffect(() => {
                commits.push(document.querySelector('[data-testid="tide-strip"]') !== null);
            });
            return null;
        };
        const tree = () => (
            <ApolloProvider client={client}>
                <TideChart />
                <Probe />
            </ApolloProvider>
        );
        const { rerender } = render(tree());
        expect(commits).toEqual([true]);
        await flush();

        mockTideData = makeSeed('B');
        commits.length = 0;
        rerender(tree());
        expect(commits).toEqual([true]);
        await flush();
    });

    describe('anti-goals', () => {
        it('drag frames inside the window cause no chart update', async () => {
            render(ui());
            await flush();
            const vp = screen.getByTestId('tide-viewport');
            const options = mockCapture.options;
            const renders = mockCapture.renders;
            const x0 = transformX();

            const calls = query.mock.calls.length;

            // 600 px left = 40 h ahead, still inside the window; pauses past the
            // 200 ms prefetch throttle so new days are requested mid-drag.
            fireEvent.pointerDown(vp, { clientX: 700, buttons: 1, pointerId: 1 });
            for (let x = 640; x >= 100; x -= 60) {
                act(() => {
                    jest.advanceTimersByTime(250);
                });
                fireEvent.pointerMove(vp, { clientX: x, buttons: 1, pointerId: 1 });
            }
            expect(transformX()).toBeCloseTo(x0 - 600);
            expect(mockCapture.options.xAxis.min).toBe(options.xAxis.min);
            // Days were marked loading (a React render), but the chart's
            // options kept their identity: no chart.update per frame.
            expect(query.mock.calls.length).toBeGreaterThan(calls);
            expect(mockCapture.options).toBe(options);
            expect(mockCapture.renders).toBe(renders);
            fireEvent.pointerUp(vp, { clientX: 100, buttons: 0, pointerId: 1 });
            await flush();
        });

        it('a re-window moves the strip origin without a visible jump', async () => {
            render(ui());
            await flush();
            const vp = screen.getByTestId('tide-viewport');
            const min0 = mockCapture.options.xAxis.min;

            // Four days ahead: past the 34 h margin (150 px + 1 day) of the window end.
            fireEvent.wheel(vp, { deltaX: 96 * 15, deltaY: 0 });
            const min1 = mockCapture.options.xAxis.min;
            expect(min1).not.toBe(min0);
            expect(min1 % MS_PER_DAY).toBe(0);
            expect(transformX()).toBeCloseTo(stripTranslateX(min1, NOW + 96 * HOUR, 300));
            await flush();
            expect(transformX()).toBeCloseTo(stripTranslateX(min1, NOW + 96 * HOUR, 300));
        });

        it('widening the viewport widens the window around the same center', async () => {
            let width = 300;
            jest.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => width);
            let notify: (() => void) | null = null;
            const g = globalThis as { ResizeObserver?: unknown };
            const original = g.ResizeObserver;
            g.ResizeObserver = class {
                constructor(cb: () => void) {
                    notify = cb;
                }
                observe() {}
                disconnect() {}
            };
            try {
                render(ui());
                await flush();
                expect(mockCapture.options.chart.width).toBeLessThan(3000);

                width = 3000;
                act(() => notify?.());
                const { chart, xAxis } = mockCapture.options;
                expect(chart.width).toBeGreaterThan(3000);
                expect(transformX()).toBeCloseTo(stripTranslateX(xAxis.min, NOW, 3000));
                await flush();
            } finally {
                g.ResizeObserver = original;
            }
        });

        it('data arriving outside the rendered window does not rebuild options', async () => {
            render(ui());
            const before = mockCapture.options;
            await flush();
            // Positive control: the edge days inside the window loaded and redrew.
            expect(mockCapture.options).not.toBe(before);

            const options = mockCapture.options;
            const renders = mockCapture.renders;
            const callsBefore = query.mock.calls.length;
            act(() => mockDays.ensureRange!(NOW + 30 * MS_PER_DAY, NOW + 32 * MS_PER_DAY));
            await flush();
            expect(query.mock.calls.length).toBeGreaterThan(callsBefore);
            expect(mockCapture.options).toBe(options);
            expect(mockCapture.renders).toBe(renders);
        });

        it('a re-seed with identical points does not rebuild options', async () => {
            const { rerender } = render(ui());
            await flush();
            const options = mockCapture.options;
            const renders = mockCapture.renders;

            mockTideData = makeSeed('A');
            rerender(ui());
            await flush();
            expect(mockCapture.options).toBe(options);
            expect(mockCapture.renders).toBe(renders);
        });

        it('the Now button appears on a clock tick once now drifts over an hour away', async () => {
            render(ui());
            await flush();
            const vp = screen.getByTestId('tide-viewport');
            // 10 px right: the center is 40 minutes before now.
            fireEvent.pointerDown(vp, { clientX: 200, buttons: 1, pointerId: 1 });
            fireEvent.pointerMove(vp, { clientX: 210, buttons: 1, pointerId: 1 });
            fireEvent.pointerUp(vp, { clientX: 210, buttons: 0, pointerId: 1 });
            await flush();
            expect(screen.queryByRole('button', { name: 'Now' })).toBeNull();

            act(() => {
                jest.advanceTimersByTime(19 * 60_000);
            });
            await flush();
            expect(screen.queryByRole('button', { name: 'Now' })).toBeNull();

            act(() => {
                jest.advanceTimersByTime(2 * 60_000);
            });
            await flush();
            expect(screen.getByRole('button', { name: 'Now' })).toBeInTheDocument();
        });
    });

    it('a re-seed that corrects one height inside the window redraws with the new height', async () => {
        const { rerender } = render(ui());
        await flush();
        const options = mockCapture.options;
        const heightAt = (opts: any, t: number) =>
            opts.series[0].data.find((p: any) => p.x === t)?.y;
        expect(heightAt(options, NOW)).toBeCloseTo(heightFor('A', NOW));

        // Same count and the same first and last timestamps; only NOW's height changes.
        const seed = makeSeed('A');
        mockTideData = {
            ...seed,
            predictions: seed.predictions!.map((p) =>
                p.timestamp === NOW ? { ...p, height: 42 } : p,
            ),
        };
        rerender(ui());
        await flush();
        expect(mockCapture.options).not.toBe(options);
        expect(heightAt(mockCapture.options, NOW)).toBe(42);
    });

    describe('zoom', () => {
        const vp = () => screen.getByTestId('tide-viewport');
        const strip = () => screen.getByTestId('tide-strip');
        const winSpan = () => mockCapture.options.xAxis.max - mockCapture.options.xAxis.min;
        /** The scaleX ratio of the strip transform (1 when absent). */
        const ratio = (): number => {
            const m = /scaleX\(([\d.e+-]+)\)/.exec(strip().style.transform);
            return m ? Number(m[1]) : 1;
        };
        /** The time at viewport x, read from the strip's transform and the drawn scale. */
        const timeAt = (x: number): number => {
            const drawnScale = mockCapture.options.chart.width / (winSpan() / HOUR);
            return mockCapture.options.xAxis.min + pxToMs((x - transformX()) / ratio(), drawnScale);
        };
        const ctrlWheel = (deltaY: number, clientX = 150) =>
            fireEvent.wheel(vp(), { deltaY, ctrlKey: true, clientX });
        const settleWheel = async () => {
            await act(async () => {
                jest.advanceTimersByTime(WHEEL_SETTLE_MS);
            });
            await flush();
        };
        /** Zooms out to a week across the viewport, centered, and settles. */
        const zoomOutFully = async () => {
            // Each wheel event zooms at most 1.2x: 15 events cover 15 -> 300/168 px/h.
            for (let i = 0; i < 15; i++) ctrlWheel(1000);
            await settleWheel();
        };
        const drawnScale = () => mockCapture.options.chart.width / (winSpan() / HOUR);
        const nowButton = () => screen.queryByRole('button', { name: 'Now' });

        it('ctrl+wheel stretches the strip without changing options, then redraws once at the new scale', async () => {
            render(ui());
            await flush();
            const before = mockCapture.renders;
            const opts = mockCapture.options;
            ctrlWheel(100);
            expect(strip().style.transform).toMatch(/scaleX\(0\.83/);
            expect(mockCapture.options).toBe(opts);
            // Tooltip and crosshair are hidden, but the grab cursor is not set.
            expect(mockChart.tooltip.hide).toHaveBeenCalledWith(0);
            expect(mockChart.xAxis[0].removePlotLine).toHaveBeenCalledWith('custom-crosshair');
            expect(vp().style.cursor).toBe('');
            // The tooltip stays suppressed during the gesture.
            expect(mockCapture.options.tooltip.formatter.call({ x: NOW, y: 5 })).toBe(false);
            await flush();
            expect(mockCapture.options).toBe(opts);
            expect(mockCapture.renders).toBe(before);

            await settleWheel();
            expect(mockCapture.renders).toBe(before + 1);
            expect(mockCapture.options.chart.width).toBeCloseTo(msToPx(winSpan(), 15 / 1.2));
            expect(strip().style.width).toBe(`${mockCapture.options.chart.width}px`);
            expect(strip().style.transform).not.toMatch(/scaleX/);
            expect(mockCapture.options.tooltip.formatter.call({ x: NOW, y: 5 })).not.toBe(false);
        });

        it('the anchor time stays under the cursor across the settle redraw', async () => {
            render(ui());
            await flush();
            const anchorX = 60;
            const t0 = timeAt(anchorX);
            ctrlWheel(300, anchorX);
            expect(ratio()).toBeLessThan(1);
            // During the stretch, the same time is still under the cursor.
            expect(Math.abs(timeAt(anchorX) - t0)).toBeLessThan(1000);
            await settleWheel();
            expect(ratio()).toBe(1);
            expect(Math.abs(timeAt(anchorX) - t0)).toBeLessThan(1000);
            // The visible range (tooltip clamp) covers the whole viewport in strip px.
            const ctx = { chart: { plotLeft: 0, plotTop: 16, get: () => undefined } };
            const left = -transformX();
            const pos = mockCapture.options.tooltip.positioner.call(ctx, 80, 40, {
                x: NOW + HOUR / 4,
                plotX: left + 2,
                plotY: 100,
            });
            expect(pos.x).toBeCloseTo(left + 4);
        });

        it('holds data updates during a zoom gesture and applies them on settle', async () => {
            render(ui());
            await flush();
            const heldDay = ts('2027-06-14T06:00:00Z');
            const hasPointAt = (t: number) =>
                mockCapture.options.series[0].data.some((p: any) => p.x === t);
            expect(mockCapture.options.xAxis.max).toBeGreaterThan(heldDay);
            expect(hasPointAt(heldDay)).toBe(false);

            ctrlWheel(100);
            const opts = mockCapture.options;
            const renders = mockCapture.renders;
            act(() => mockDays.ensureRange!(heldDay, heldDay + HOUR));
            await flush();
            // The day loaded, but nothing redraws mid-gesture.
            expect(mockCapture.options).toBe(opts);
            expect(mockCapture.renders).toBe(renders);

            await settleWheel();
            expect(mockCapture.options).not.toBe(opts);
            expect(hasPointAt(heldDay)).toBe(true);
        });

        /** Serves day 2027-06-14 with a 20 ft height, above station A's range. */
        const serveHighDay = (highDay: number) =>
            query.mockImplementation((opts: { variables: Vars }) => {
                const res = responseFor(opts.variables);
                res.data.tides.predictions = res.data.tides.predictions.map((p) =>
                    p.timestamp >= highDay && p.timestamp < highDay + MS_PER_DAY
                        ? { ...p, height: 20 }
                        : p,
                );
                return Promise.resolve(res);
            });
        const overlayTop = () => {
            const labels = screen.getAllByTestId('y-axis-label');
            return labels[labels.length - 1].textContent;
        };

        it('held data that grows the y-range settles in exactly one redraw', async () => {
            render(ui());
            await flush();
            const highDay = ts('2027-06-14T00:00:00Z');
            serveHighDay(highDay);
            ctrlWheel(100);
            await flush();
            const yMax0 = mockCapture.options.yAxis.max;
            expect(yMax0).toBeLessThan(20);
            act(() => mockDays.ensureRange!(highDay + 6 * HOUR, highDay + 7 * HOUR));
            await flush();
            const before = mockCapture.renders;

            await settleWheel();
            // Data, window, scale, and the grown y-range in one chart update.
            expect(mockCapture.renders).toBe(before + 1);
            expect(mockCapture.options.yAxis.max).toBeGreaterThanOrEqual(20);
            expect(overlayTop()).toBe(`${mockCapture.options.yAxis.tickPositions.at(-1)} ft`);
        });

        it('idle data that grows the y-range redraws once per arrival', async () => {
            render(ui());
            await flush();
            const highDay = ts('2027-06-14T00:00:00Z');
            serveHighDay(highDay);
            const before = mockCapture.renders;
            act(() => mockDays.ensureRange!(highDay + 6 * HOUR, highDay + 7 * HOUR));
            await flush();
            // The loading mark re-renders without a chart update; the arrival is one update.
            expect(mockCapture.renders).toBe(before + 1);
            expect(mockCapture.options.yAxis.max).toBeGreaterThanOrEqual(20);
        });

        it('a pinch that takes over a wheel zoom keeps holding data until it ends', async () => {
            render(ui());
            await flush();
            const heldDay = ts('2027-06-14T06:00:00Z');
            ctrlWheel(100);
            const opts = mockCapture.options;
            act(() => mockDays.ensureRange!(heldDay, heldDay + HOUR));
            await flush();

            // A second zoom start (pinch) with no settle in between.
            fireEvent.pointerDown(vp(), { clientX: 100, pointerId: 1, pointerType: 'touch' });
            fireEvent.pointerDown(vp(), {
                clientX: 200,
                pointerId: 2,
                pointerType: 'touch',
                isPrimary: false,
            });
            // Another chunk arrives (outside the window) and re-renders.
            act(() => mockDays.ensureRange!(NOW + 40 * MS_PER_DAY, NOW + 41 * MS_PER_DAY));
            await flush();
            expect(mockCapture.options).toBe(opts);

            fireEvent.pointerUp(vp(), { clientX: 200, pointerId: 2, pointerType: 'touch', isPrimary: false });
            await flush();
            expect(mockCapture.options).not.toBe(opts);
            expect(mockCapture.options.series[0].data.some((p: any) => p.x === heldDay)).toBe(true);
            fireEvent.pointerUp(vp(), { clientX: 100, pointerId: 1, pointerType: 'touch' });
            await flush();
        });

        it('a drag that interrupts an unsettled wheel zoom commits it once, with held data', async () => {
            render(ui());
            await flush();
            const heldDay = ts('2027-06-14T06:00:00Z');
            const hasPointAt = (t: number) =>
                mockCapture.options.series[0].data.some((p: any) => p.x === t);
            ctrlWheel(100);
            act(() => mockDays.ensureRange!(heldDay, heldDay + HOUR));
            await flush();
            const renders = mockCapture.renders;
            expect(hasPointAt(heldDay)).toBe(false);

            // The drag starts before the wheel settle fires.
            fireEvent.pointerDown(vp(), { clientX: 200, buttons: 1, pointerId: 1 });
            fireEvent.pointerMove(vp(), { clientX: 260, buttons: 1, pointerId: 1 });
            await flush();
            expect(mockCapture.renders).toBe(renders + 1);
            expect(drawnScale()).toBeCloseTo(15 / 1.2);
            expect(ratio()).toBe(1);
            expect(hasPointAt(heldDay)).toBe(true);

            // Later drag frames do not redraw.
            fireEvent.pointerMove(vp(), { clientX: 280, buttons: 1, pointerId: 1 });
            await flush();
            expect(mockCapture.renders).toBe(renders + 1);
            fireEvent.pointerUp(vp(), { clientX: 280, buttons: 0, pointerId: 1 });
            await flush();
        });

        it('re-clamps the scale when the viewport widens, idle or mid-press', async () => {
            let width = 300;
            jest.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => width);
            let notify: (() => void) | null = null;
            const g = globalThis as { ResizeObserver?: unknown };
            const original = g.ResizeObserver;
            g.ResizeObserver = class {
                constructor(cb: () => void) {
                    notify = cb;
                }
                observe() {}
                disconnect() {}
            };
            try {
                render(ui());
                await flush();
                await zoomOutFully();
                expect(drawnScale()).toBeCloseTo(300 / 168);

                // Idle: the controller settles and the chart redraws at the clamp.
                width = 1200;
                act(() => notify?.());
                await flush();
                expect(drawnScale()).toBeCloseTo(1200 / 168);
                expect(transformX()).toBeCloseTo(
                    stripTranslateX(mockCapture.options.xAxis.min, NOW, 1200, 1200 / 168),
                );

                // Back to narrow and fully out again.
                width = 300;
                act(() => notify?.());
                await flush();
                await zoomOutFully();
                expect(drawnScale()).toBeCloseTo(300 / 168);

                // Mid-press: no settle comes from the controller, the chart still commits.
                fireEvent.pointerDown(vp(), { clientX: 150, buttons: 1, pointerId: 1 });
                width = 1200;
                act(() => notify?.());
                await flush();
                expect(drawnScale()).toBeCloseTo(1200 / 168);
                expect(ratio()).toBe(1);
                fireEvent.pointerUp(vp(), { clientX: 150, buttons: 0, pointerId: 1 });
                await flush();
            } finally {
                g.ResizeObserver = original;
            }
        });

        it('resets to the default scale on station change', async () => {
            const { rerender } = render(ui());
            await flush();
            await zoomOutFully();
            expect(drawnScale()).toBeCloseTo(300 / 168);

            // A zoom still in progress when the station changes.
            ctrlWheel(100);
            mockTideData = makeSeed('B');
            rerender(ui());
            await flush();
            expect(mockCapture.options.chart.width).toBe(msToPx(winSpan(), 15));
            expect(strip().style.transform).not.toMatch(/scaleX/);
            expect(transformX()).toBeCloseTo(stripTranslateX(mockCapture.options.xAxis.min, NOW, 300));

            // Data is not held: a new day inside the window redraws.
            const opts = mockCapture.options;
            const day = mockCapture.options.xAxis.max - 12 * HOUR;
            act(() => mockDays.ensureRange!(day, day + HOUR));
            await flush();
            expect(mockCapture.options).not.toBe(opts);
        });

        it('Now button uses a pixel threshold at week view', async () => {
            render(ui());
            await flush();
            await zoomOutFully();
            const scale = 300 / 168;
            expect(drawnScale()).toBeCloseTo(scale);
            expect(nowButton()).toBeNull();

            // Three hours (~5 px): no Now button, at settle or on a clock tick.
            fireEvent.wheel(vp(), { deltaX: msToPx(3 * HOUR, scale), deltaY: 0 });
            await settleWheel();
            expect(nowButton()).toBeNull();
            act(() => {
                jest.advanceTimersByTime(60_000);
            });
            await flush();
            expect(nowButton()).toBeNull();

            // One day (~43 px): the Now button shows.
            fireEvent.wheel(vp(), { deltaX: msToPx(24 * HOUR, scale), deltaY: 0 });
            await settleWheel();
            expect(nowButton()).not.toBeNull();
        });

        it('zoom-out prefetches the wider span through the per-day cache, not the context query', async () => {
            render(ui());
            await flush();
            mockEnsureCalls.length = 0;
            await zoomOutFully();
            const [a, b] = mockEnsureCalls[mockEnsureCalls.length - 1];
            expect(b - a).toBeGreaterThanOrEqual(7 * MS_PER_DAY + 4 * MS_PER_DAY - 1);
            // Days come through the per-day cache only (never the context's seed query).
            for (const [opts] of query.mock.calls) expect(opts.fetchPolicy).toBe('no-cache');
            // The window widened to cover the week plus margins.
            expect(winSpan()).toBeGreaterThanOrEqual(11 * MS_PER_DAY);
        });
    });

    it('renders nothing without tide data', () => {
        mockTideData = null;
        const { container } = render(ui());
        expect(container.innerHTML).toBe('');
    });

    describe('date jump', () => {
        const dateButton = () => screen.getByRole('button', { name: 'Jump to date' });
        const dateInput = () => screen.getByTestId('tide-date-input') as HTMLInputElement;
        const nowButton = () => screen.queryByRole('button', { name: 'Now' });
        const proto = HTMLInputElement.prototype as unknown as { showPicker?: unknown };
        const hadShowPicker = Object.prototype.hasOwnProperty.call(proto, 'showPicker');
        const originalShowPicker = proto.showPicker;
        const settle = (ms = 600) =>
            act(() => {
                jest.advanceTimersByTime(ms);
            });

        afterEach(() => {
            if (hadShowPicker) proto.showPicker = originalShowPicker;
            else delete proto.showPicker;
        });

        it('shows the Jump to date button even when centered on now', async () => {
            render(ui());
            await flush();
            expect(dateButton()).toBeInTheDocument();
            expect(nowButton()).toBeNull();
        });

        it('opening the picker presets the centered day and the +-365-day range, then calls showPicker', async () => {
            const showPicker = jest.fn();
            proto.showPicker = showPicker;
            render(ui());
            await flush();
            fireEvent.click(dateButton());
            expect(dateInput().value).toBe('2027-06-10');
            expect(dateInput().min).toBe('2026-06-10');
            expect(dateInput().max).toBe('2028-06-09');
            expect(showPicker).toHaveBeenCalledTimes(1);
        });

        it('falls back to focus and click when showPicker is missing', async () => {
            delete proto.showPicker;
            const click = jest.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
            render(ui());
            await flush();
            fireEvent.click(dateButton());
            expect(document.activeElement).toBe(dateInput());
            expect(click).toHaveBeenCalledTimes(1);
        });

        it('falls back to focus and click when showPicker throws', async () => {
            proto.showPicker = () => {
                throw new Error('NotAllowedError');
            };
            const click = jest.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
            render(ui());
            await flush();
            expect(() => fireEvent.click(dateButton())).not.toThrow();
            expect(document.activeElement).toBe(dateInput());
            expect(click).toHaveBeenCalledTimes(1);
        });

        // iOS Safari: showPicker() is a silent no-op, so the picker only opens
        // when the tap lands on the date input itself. The input therefore
        // covers the icon button and must accept pointer events.
        it('lays the date input over the icon so a tap lands on it (iOS)', async () => {
            render(ui());
            await flush();
            const style = dateInput().style;
            expect(style.pointerEvents).not.toBe('none');
            expect(style.position).toBe('absolute');
            expect(style.inset).toBe('0');
            expect(style.width).toBe('100%');
            expect(style.height).toBe('100%');
        });

        it('presets the centered day and range when the input is pressed, before the picker opens', async () => {
            render(ui());
            await flush();
            fireEvent.pointerDown(dateInput());
            expect(dateInput().value).toBe('2027-06-10');
            expect(dateInput().min).toBe('2026-06-10');
            expect(dateInput().max).toBe('2028-06-09');
        });

        it('a click on the input calls showPicker (desktop) without re-clicking the input', async () => {
            const showPicker = jest.fn();
            proto.showPicker = showPicker;
            const click = jest.spyOn(HTMLInputElement.prototype, 'click');
            render(ui());
            await flush();
            fireEvent.click(dateInput());
            expect(showPicker).toHaveBeenCalledTimes(1);
            expect(click).not.toHaveBeenCalled();
            click.mockRestore();
        });

        it('a click on the input tolerates a missing or throwing showPicker', async () => {
            delete proto.showPicker;
            render(ui());
            await flush();
            expect(() => fireEvent.click(dateInput())).not.toThrow();
            proto.showPicker = () => {
                throw new Error('NotAllowedError');
            };
            expect(() => fireEvent.click(dateInput())).not.toThrow();
        });

        it('picking a date animates to local noon of that day and loads it', async () => {
            proto.showPicker = jest.fn();
            render(ui());
            await flush();
            fireEvent.click(dateButton());
            query.mockClear();
            fireEvent.change(dateInput(), { target: { value: '2027-07-04' } });
            const covers = (v: Vars) =>
                v.startDateTime <= '2027-07-04T12' && '2027-07-04T12' < v.endDateTime;
            const covered = () =>
                query.mock.calls.some((c) => covers((c[0] as { variables: Vars }).variables));
            if (!covered()) await flush();
            expect(covered()).toBe(true);
            settle();
            await flush();
            expect(transformX()).toBeCloseTo(
                stripTranslateX(mockCapture.options.xAxis.min, ts('2027-07-04T12:00:00Z'), 300),
            );
            expect(nowButton()).toBeInTheDocument();
        });

        it('keeps the calendar button last so Now appears to its left', async () => {
            proto.showPicker = jest.fn();
            render(ui());
            await flush();
            fireEvent.click(dateButton());
            fireEvent.change(dateInput(), { target: { value: '2027-07-04' } });
            settle();
            await flush();
            const now = nowButton() as HTMLElement;
            expect(now).toBeInTheDocument();
            expect(now.compareDocumentPosition(dateButton()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            const row = now.parentElement as HTMLElement;
            expect(row.lastElementChild).toContainElement(dateButton());
            expect(dateInput()).toHaveAttribute('aria-label', 'Date to jump to');
            expect(dateInput()).not.toHaveAttribute('aria-hidden');
            expect(dateInput().style.fontSize).toBe('16px');
        });

        it('ignores partial, empty, and out-of-range values', async () => {
            proto.showPicker = jest.fn();
            render(ui());
            await flush();
            fireEvent.click(dateButton());
            const x0 = transformX();
            for (const value of ['', '0002-06-10', '2029-01-01']) {
                fireEvent.change(dateInput(), { target: { value } });
                settle();
                expect(transformX()).toBeCloseTo(x0);
                expect(nowButton()).toBeNull();
            }
        });

        it('validates the range at change time, even without a prior open', async () => {
            render(ui());
            await flush();
            const x0 = transformX();
            fireEvent.change(dateInput(), { target: { value: '2029-01-01' } });
            settle();
            expect(transformX()).toBeCloseTo(x0);
            fireEvent.change(dateInput(), { target: { value: '2027-07-04' } });
            settle();
            await flush();
            expect(transformX()).not.toBeCloseTo(x0);
        });

        it('Now returns from a jumped date and resumes following', async () => {
            proto.showPicker = jest.fn();
            render(ui());
            await flush();
            const x0 = transformX();
            fireEvent.click(dateButton());
            fireEvent.change(dateInput(), { target: { value: '2027-07-04' } });
            settle();
            await flush();
            expect(nowButton()).toBeInTheDocument();
            fireEvent.click(nowButton() as HTMLElement);
            settle();
            await flush();
            expect(transformX()).toBeCloseTo(x0);
            expect(nowButton()).toBeNull();
        });
    });

    describe('moon row', () => {
        const uiAt = (latitude?: number) => (
            <ApolloProvider client={client}>
                <TideChart latitude={latitude} />
            </ApolloProvider>
        );
        const vp = () => screen.getByTestId('tide-viewport');
        const moons = () => Array.from(document.querySelectorAll<SVGGElement>('[data-moon-key]'));
        const moon = (key: string) => document.querySelector(`[data-moon-key="${key}"]`) as SVGGElement;
        const card = () => screen.queryByTestId('moon-details');
        /** Today, at the center of the viewport (UTC-offset station, so noon is 12:00Z). */
        const TODAY = '2027-06-10';
        let nextPointer = 10;
        const tap = (el: Element, clientX = 150) => {
            const pointerId = nextPointer++;
            fireEvent.pointerDown(el, { pointerType: 'touch', pointerId, clientX, buttons: 1 });
            fireEvent.pointerUp(el, { pointerType: 'touch', pointerId, clientX, buttons: 0 });
        };
        /** The rendered day keys, from the drawn window (whole UTC days here). */
        const windowDays = () => {
            const { min, max } = mockCapture.options.xAxis;
            const out: { key: string; start: number; end: number }[] = [];
            for (let t = min; t < max; t += MS_PER_DAY) {
                out.push({ key: new Date(t).toISOString().slice(0, 10), start: t, end: t + MS_PER_DAY });
            }
            return out;
        };
        /** A moon's center x in the viewport, from the strip transform (no zoom stretch). */
        const moonViewportX = (key: string) =>
            transformX() + msToPx(ts(`${key}T12:00:00Z`) - mockCapture.options.xAxis.min, 15);
        const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

        it('renders one moon per rendered day inside the strip', async () => {
            render(uiAt(42));
            await flush();
            const strip = screen.getByTestId('tide-strip');
            const row = screen.getByTestId('moon-row');
            expect(strip.contains(row)).toBe(true);
            const keys = moons().map((g) => g.getAttribute('data-moon-key'));
            expect(keys).toEqual(windowDays().map((d) => d.key));
            expect(row.getAttribute('width')).toBe(String(msToPx(mockCapture.options.xAxis.max - mockCapture.options.xAxis.min)));
        });

        it('hover opens the details card and leaving closes it', async () => {
            render(uiAt(42));
            await flush();
            expect(card()).toBeNull();
            fireEvent.pointerEnter(moon(TODAY), { pointerType: 'mouse' });
            expect(card()).toBeInTheDocument();
            expect(vp().contains(card())).toBe(true);
            fireEvent.pointerLeave(moon(TODAY), { pointerType: 'mouse' });
            expect(card()).toBeNull();
        });

        it('tap opens a pinned card; tapping the same moon closes it', async () => {
            render(uiAt(42));
            await flush();
            tap(moon(TODAY));
            expect(card()).toBeInTheDocument();
            // A pinned card ignores mouse hover changes.
            fireEvent.pointerLeave(moon(TODAY), { pointerType: 'mouse' });
            expect(card()).toBeInTheDocument();
            tap(moon(TODAY));
            expect(card()).toBeNull();
        });

        it('tapping another moon moves the pinned card to it', async () => {
            render(uiAt(42));
            await flush();
            tap(moon(TODAY));
            const left0 = card()!.style.left;
            tap(moon('2027-06-09'));
            expect(card()).toBeInTheDocument();
            expect(card()!.style.left).not.toBe(left0);
        });

        it('tapping elsewhere in the viewport closes a pinned card', async () => {
            render(uiAt(42));
            await flush();
            tap(moon(TODAY));
            expect(card()).toBeInTheDocument();
            fireEvent.pointerDown(screen.getByTestId('hc'), { pointerType: 'touch', pointerId: 99, clientX: 150 });
            expect(card()).toBeNull();
            fireEvent.pointerUp(screen.getByTestId('hc'), { pointerType: 'touch', pointerId: 99, clientX: 150 });
        });

        it('a drag closes the card and a drag that starts on a moon does not open one', async () => {
            render(uiAt(42));
            await flush();
            const x0 = transformX();
            fireEvent.pointerDown(moon(TODAY), { pointerType: 'touch', pointerId: 1, clientX: 150, buttons: 1 });
            fireEvent.pointerMove(moon(TODAY), { pointerType: 'touch', pointerId: 1, clientX: 190, buttons: 1 });
            fireEvent.pointerUp(moon(TODAY), { pointerType: 'touch', pointerId: 1, clientX: 190, buttons: 0 });
            expect(card()).toBeNull();
            expect(transformX()).not.toBeCloseTo(x0);
            act(() => {
                jest.advanceTimersByTime(2000);
            });
            await flush();

            // A card open when a drag starts (here, on its own moon) closes.
            tap(moon(TODAY));
            expect(card()).toBeInTheDocument();
            fireEvent.pointerDown(moon(TODAY), { pointerType: 'touch', pointerId: 2, clientX: 150, buttons: 1 });
            expect(card()).toBeInTheDocument();
            fireEvent.pointerMove(moon(TODAY), { pointerType: 'touch', pointerId: 2, clientX: 110, buttons: 1 });
            expect(card()).toBeNull();
            fireEvent.pointerUp(moon(TODAY), { pointerType: 'touch', pointerId: 2, clientX: 110, buttons: 0 });
            expect(card()).toBeNull();
        });

        it('zoom and keyboard movement close the card', async () => {
            render(uiAt(42));
            await flush();
            tap(moon(TODAY));
            expect(card()).toBeInTheDocument();
            fireEvent.keyDown(vp(), { key: 'ArrowRight' });
            act(() => {
                jest.advanceTimersByTime(400);
            });
            await flush();
            expect(card()).toBeNull();

            // Zoom out first, so `+` really changes the scale.
            fireEvent.keyDown(vp(), { key: '-' });
            await flush();
            const zoomedWidth = mockCapture.options.chart.width;
            tap(moon(TODAY));
            expect(card()).toBeInTheDocument();
            fireEvent.keyDown(vp(), { key: '+' });
            await flush();
            expect(mockCapture.options.chart.width).not.toBe(zoomedWidth);
            expect(card()).toBeNull();

            tap(moon(TODAY));
            expect(card()).toBeInTheDocument();
            fireEvent.wheel(vp(), { deltaY: 100, ctrlKey: true, clientX: 150 });
            expect(card()).toBeNull();
            await act(async () => {
                jest.advanceTimersByTime(WHEEL_SETTLE_MS);
            });
            await flush();

            tap(moon(TODAY));
            expect(card()).toBeInTheDocument();
            fireEvent.keyDown(vp(), { key: 'Home' });
            act(() => {
                jest.advanceTimersByTime(600);
            });
            await flush();
            expect(card()).toBeNull();
        });

        it('a resting mouse does not open cards while a wheel pan moves the view, and does after it settles', async () => {
            render(uiAt(42));
            await flush();
            // Moons slide under a still cursor during the pan: no card.
            fireEvent.wheel(vp(), { deltaX: 60, deltaY: 0 });
            fireEvent.pointerEnter(moon(TODAY), { pointerType: 'mouse' });
            expect(card()).toBeNull();
            fireEvent.pointerLeave(moon(TODAY), { pointerType: 'mouse' });
            fireEvent.pointerEnter(moon('2027-06-09'), { pointerType: 'mouse' });
            expect(card()).toBeNull();
            fireEvent.pointerLeave(moon('2027-06-09'), { pointerType: 'mouse' });

            await act(async () => {
                jest.advanceTimersByTime(WHEEL_SETTLE_MS);
            });
            await flush();
            fireEvent.pointerEnter(moon(TODAY), { pointerType: 'mouse' });
            expect(card()).toBeInTheDocument();
            fireEvent.pointerLeave(moon(TODAY), { pointerType: 'mouse' });
            expect(card()).toBeNull();
        });

        it('a resting mouse does not open cards during a key animation; a tap still does', async () => {
            render(uiAt(42));
            await flush();
            fireEvent.keyDown(vp(), { key: 'ArrowRight' });
            act(() => {
                jest.advanceTimersByTime(100);
            });
            fireEvent.pointerEnter(moon(TODAY), { pointerType: 'mouse' });
            expect(card()).toBeNull();
            fireEvent.pointerLeave(moon(TODAY), { pointerType: 'mouse' });

            act(() => {
                jest.advanceTimersByTime(400);
            });
            await flush();
            fireEvent.pointerEnter(moon(TODAY), { pointerType: 'mouse' });
            expect(card()).toBeInTheDocument();
            fireEvent.pointerLeave(moon(TODAY), { pointerType: 'mouse' });

            // Taps are not gated by movement.
            fireEvent.keyDown(vp(), { key: 'ArrowLeft' });
            act(() => {
                jest.advanceTimersByTime(100);
            });
            tap(moon(TODAY));
            expect(card()).toBeInTheDocument();
        });

        it('opening a card hides the tide tooltip and crosshair', async () => {
            render(uiAt(42));
            await flush();
            mockChart.tooltip.hide.mockClear();
            mockChart.xAxis[0].removePlotLine.mockClear();
            tap(moon(TODAY));
            expect(card()).toBeInTheDocument();
            expect(mockChart.tooltip.hide).toHaveBeenCalledWith(0);
            expect(mockChart.xAxis[0].removePlotLine).toHaveBeenCalledWith('custom-crosshair');
            tap(moon(TODAY));
            expect(card()).toBeNull();

            mockChart.tooltip.hide.mockClear();
            mockChart.xAxis[0].removePlotLine.mockClear();
            fireEvent.pointerEnter(moon(TODAY), { pointerType: 'mouse' });
            expect(card()).toBeInTheDocument();
            expect(mockChart.tooltip.hide).toHaveBeenCalledWith(0);
            expect(mockChart.xAxis[0].removePlotLine).toHaveBeenCalledWith('custom-crosshair');
        });

        it('card is placed under its moon and clamped inside the viewport', async () => {
            render(uiAt(42));
            await flush();
            const width = 300;
            for (const key of [TODAY, '2027-06-09', '2027-06-11']) {
                fireEvent.pointerEnter(moon(key), { pointerType: 'mouse' });
                const expected = clamp(moonViewportX(key) - MOON_CARD_WIDTH / 2, 4, width - MOON_CARD_WIDTH - 4);
                expect(parseFloat(card()!.style.left)).toBeCloseTo(expected);
                expect(parseFloat(card()!.style.top)).toBe(MOON_ROW_HEIGHT + 4);
                fireEvent.pointerLeave(moon(key), { pointerType: 'mouse' });
            }
            // The centered moon is not clamped; its neighbors are, one each side.
            fireEvent.pointerEnter(moon(TODAY), { pointerType: 'mouse' });
            expect(parseFloat(card()!.style.left)).toBeCloseTo(150 - MOON_CARD_WIDTH / 2);
            fireEvent.pointerLeave(moon(TODAY), { pointerType: 'mouse' });
            fireEvent.pointerEnter(moon('2027-06-09'), { pointerType: 'mouse' });
            expect(parseFloat(card()!.style.left)).toBe(4);
            fireEvent.pointerLeave(moon('2027-06-09'), { pointerType: 'mouse' });
            fireEvent.pointerEnter(moon('2027-06-11'), { pointerType: 'mouse' });
            expect(parseFloat(card()!.style.left)).toBe(width - MOON_CARD_WIDTH - 4);
        });

        it('shrinks the card to fit a viewport narrower than the card', async () => {
            jest.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(240);
            render(uiAt(42));
            await flush();
            fireEvent.pointerEnter(moon(TODAY), { pointerType: 'mouse' });
            const cardWidth = 240 - 2 * 4;
            expect(parseFloat(card()!.style.left)).toBe(4);
            const gauge = card()!.querySelector('svg')!;
            expect(gauge.getAttribute('width')).toBe(String(cardWidth - (MOON_CARD_WIDTH - GAUGE_WIDTH)));
        });

        it('a follow tick keeps a pinned card open and under its moon', async () => {
            render(uiAt(42));
            await flush();
            tap(moon(TODAY));
            const x0 = transformX();
            act(() => {
                jest.advanceTimersByTime(60_000);
            });
            await flush();
            expect(transformX()).not.toBeCloseTo(x0, 3);
            expect(card()).toBeInTheDocument();
            expect(parseFloat(card()!.style.left)).toBeCloseTo(moonViewportX(TODAY) - MOON_CARD_WIDTH / 2);
        });

        it('no latitude renders northern moons', async () => {
            const litPaths = () =>
                moonDaysFor(windowDays(), () => 0)
                    .filter((d) => d.fraction > 0.05 && d.fraction < 0.95)
                    .map((d) => ({
                        d,
                        path: moon(d.key).querySelector('path[fill="#FFF3C4"]')!.getAttribute('d'),
                        cx: msToPx(d.noon - mockCapture.options.xAxis.min, 15),
                    }));

            const { unmount } = render(uiAt(undefined));
            await flush();
            const north = litPaths();
            expect(north.length).toBeGreaterThan(0);
            expect(north.some(({ d }) => d.waxing)).toBe(true);
            for (const { d, path, cx } of north) {
                expect(path).toBe(moonLitPath(cx, MOON_CY, d.radius, d.fraction, d.waxing));
            }
            unmount();

            render(uiAt(-14.3));
            await flush();
            const south = litPaths();
            for (const { d, path, cx } of south) {
                expect(path).toBe(moonLitPath(cx, MOON_CY, d.radius, d.fraction, !d.waxing));
            }
            expect(south.map((p) => p.path)).not.toEqual(north.map((p) => p.path));
        });

        it('station change closes the card', async () => {
            const { rerender } = render(uiAt(42));
            await flush();
            tap(moon(TODAY));
            expect(card()).toBeInTheDocument();
            mockTideData = makeSeed('B');
            rerender(uiAt(42));
            await flush();
            expect(card()).toBeNull();
            expect(moons().length).toBeGreaterThan(0);
        });

        it('new data for the same window keeps the moons in place', async () => {
            render(uiAt(42));
            await flush();
            const xs = () => moons().map((g) => g.querySelector('rect')!.getAttribute('x'));
            const before = xs();
            expect(before.length).toBe(windowDays().length);
            const opts = mockCapture.options;
            const day = mockCapture.options.xAxis.max - 12 * HOUR;
            act(() => mockDays.ensureRange!(day, day + HOUR));
            await flush();
            // The data version bumped (new options) with the same window.
            expect(mockCapture.options).not.toBe(opts);
            expect(mockCapture.options.xAxis.min).toBe(opts.xAxis.min);
            expect(xs()).toEqual(before);
        });
    });
});
