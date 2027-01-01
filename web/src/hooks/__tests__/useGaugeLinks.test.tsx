import { FC, ReactNode, StrictMode, createElement, useEffect, useLayoutEffect, useState } from 'react';
import { TextEncoder } from 'util';
import { act, renderHook } from '@testing-library/react';
import { useGaugeLinks } from '../useGaugeLinks';

const FIRST = 'AAECAwQFBgcICQoLDA0ODw';
const SECOND = 'EBESExQVFhcYGRobHB0eHw';
const THIRD = 'ICEiIyQlJicoKSorLC0uLw';

const LINKED = { severity: 'success', text: 'Your gauge is linked' };
const INCOMPLETE = {
    severity: 'error',
    text: "This gauge link isn't complete. Scan the code on the gauge again.",
};
const FORGETFUL = {
    severity: 'error',
    text: "This browser can't remember the gauge. Try without private browsing.",
};

const stored = () => JSON.parse(localStorage.getItem('gauges') ?? '[]');
const store = (...gauges: { secret: string; label: string }[]) =>
    localStorage.setItem('gauges', JSON.stringify(gauges));
const open = (url: string) => window.history.replaceState(null, '', url);
const follow = (secret: string) => act(() => {
    open(`/#d=${secret}`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
});
const refuseToStore = () =>
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('blocked');
    });

beforeEach(() => open('/'));

afterEach(() => {
    jest.restoreAllMocks();
    localStorage.clear();
});

describe('useGaugeLinks', () => {
    it('has no gauge and no notice in a browser that was never linked', () => {
        const { result } = renderHook(() => useGaugeLinks());
        expect(result.current.gauges).toEqual([]);
        expect(result.current.selected).toBeNull();
        expect(result.current.notice).toBeNull();
    });

    it('loads the stored gauges and selects the one linked last', () => {
        store({ secret: FIRST, label: 'Kitchen' }, { secret: SECOND, label: 'Office' });
        const { result } = renderHook(() => useGaugeLinks());
        expect(result.current.gauges).toHaveLength(2);
        expect(result.current.selected).toEqual({ secret: SECOND, label: 'Office' });
        expect(result.current.notice).toBeNull();
    });

    it('renders nothing from the browser on the server', () => {
        store({ secret: FIRST, label: 'Kitchen' });
        open(`/#d=${SECOND}`);
        // react-dom/server needs TextEncoder when it loads, and jsdom has none.
        Object.defineProperty(globalThis, 'TextEncoder', { configurable: true, value: TextEncoder });
        const { renderToString } = jest.requireActual('react-dom/server');
        const Probe = () => {
            const { gauges, selected, notice } = useGaugeLinks();
            return createElement('p', null, `${gauges.length} ${selected} ${notice}`);
        };
        expect(renderToString(createElement(Probe))).toBe('<p>0 null null</p>');
        expect(window.location.hash).toBe(`#d=${SECOND}`);
    });

    it('saves and selects a link on load, and removes it from the address bar', () => {
        window.history.replaceState({ kept: true }, '', `/tides?units=ft#d=${FIRST}`);
        const { result } = renderHook(() => useGaugeLinks());

        const gauge = { secret: FIRST, label: 'My gauge' };
        expect(result.current.gauges).toEqual([gauge]);
        expect(result.current.selected).toEqual(gauge);
        expect(result.current.notice).toEqual(LINKED);
        expect(stored()).toEqual([gauge]);
        expect(window.location.pathname).toBe('/tides');
        expect(window.location.search).toBe('?units=ft');
        expect(window.location.hash).toBe('');
        expect(window.history.state).toEqual({ kept: true });
    });

    it('saves nothing from a broken link, and removes it too', () => {
        open('/#d=tooShort');
        const { result } = renderHook(() => useGaugeLinks());
        expect(result.current.gauges).toEqual([]);
        expect(result.current.notice).toEqual(INCOMPLETE);
        expect(localStorage.getItem('gauges')).toBeNull();
        expect(window.location.hash).toBe('');
    });

    it('leaves another kind of hash alone', () => {
        open('/#about');
        const { result } = renderHook(() => useGaugeLinks());
        expect(result.current.notice).toBeNull();
        expect(window.location.hash).toBe('#about');
    });

    it('keeps one gauge and its label when the same link is opened again', () => {
        store({ secret: SECOND, label: 'Office' }, { secret: FIRST, label: 'Kitchen' });
        open(`/#d=${FIRST}`);
        const { result } = renderHook(() => useGaugeLinks());
        expect(result.current.gauges).toHaveLength(2);
        expect(result.current.selected).toEqual({ secret: FIRST, label: 'Kitchen' });
        expect(result.current.notice).toEqual(LINKED);
        expect(stored()).toHaveLength(2);
    });

    it('links a gauge opened in a tab that already has the site open', () => {
        open(`/#d=${FIRST}`);
        const { result } = renderHook(() => useGaugeLinks());
        follow(SECOND);

        const second = { secret: SECOND, label: 'Gauge 2' };
        expect(result.current.gauges).toEqual([{ secret: FIRST, label: 'My gauge' }, second]);
        expect(result.current.selected).toEqual(second);
        expect(result.current.notice).toEqual(LINKED);
        expect(window.location.hash).toBe('');
    });

    it('numbers a new gauge with the lowest number not in use', () => {
        store({ secret: FIRST, label: 'My gauge' }, { secret: SECOND, label: 'Gauge 3' });
        open(`/#d=${THIRD}`);
        const { result } = renderHook(() => useGaugeLinks());
        expect(result.current.selected).toEqual({ secret: THIRD, label: 'Gauge 2' });
    });

    it('stops listening for links when unmounted', () => {
        const { unmount } = renderHook(() => useGaugeLinks());
        unmount();
        follow(FIRST);
        expect(localStorage.getItem('gauges')).toBeNull();
    });

    it('leaves one gauge and the right notice in strict mode', () => {
        open(`/#d=${FIRST}`);
        const { result } = renderHook(() => useGaugeLinks(), { wrapper: StrictMode });
        expect(result.current.gauges).toEqual([{ secret: FIRST, label: 'My gauge' }]);
        expect(result.current.notice).toEqual(LINKED);
    });

    it('keeps the gauge for this page when the browser cannot store it', () => {
        refuseToStore();
        open(`/#d=${FIRST}`);
        const { result } = renderHook(() => useGaugeLinks(), { wrapper: StrictMode });

        const gauge = { secret: FIRST, label: 'My gauge' };
        expect(result.current.gauges).toEqual([gauge]);
        expect(result.current.selected).toEqual(gauge);
        expect(result.current.notice).toEqual(FORGETFUL);
        expect(window.location.hash).toBe('');

        follow(SECOND);
        act(() => result.current.rename(FIRST, 'Kitchen'));
        expect(result.current.gauges).toEqual([
            { secret: FIRST, label: 'Kitchen' },
            { secret: SECOND, label: 'Gauge 2' },
        ]);
    });

    it('selects a gauge', () => {
        store({ secret: FIRST, label: 'Kitchen' }, { secret: SECOND, label: 'Office' });
        const { result } = renderHook(() => useGaugeLinks());
        act(() => result.current.select(FIRST));
        expect(result.current.selected).toEqual({ secret: FIRST, label: 'Kitchen' });
    });

    it('selects the one linked last of those left when the selected one is removed', () => {
        store(
            { secret: FIRST, label: 'Kitchen' },
            { secret: SECOND, label: 'Office' },
            { secret: THIRD, label: 'Boat house' }
        );
        const { result } = renderHook(() => useGaugeLinks());
        act(() => result.current.select(FIRST));
        act(() => result.current.remove(FIRST));
        expect(result.current.selected?.secret).toBe(THIRD);
        act(() => result.current.remove(THIRD));
        expect(result.current.selected?.secret).toBe(SECOND);
    });

    it('keeps the selected gauge when a rename brings in one linked in another tab', () => {
        store({ secret: FIRST, label: 'Kitchen' });
        const { result } = renderHook(() => useGaugeLinks());
        store({ secret: FIRST, label: 'Kitchen' }, { secret: SECOND, label: 'Office' });
        act(() => result.current.rename(FIRST, 'Galley'));
        expect(result.current.gauges).toHaveLength(2);
        expect(result.current.selected).toEqual({ secret: FIRST, label: 'Galley' });
    });

    it('renames a gauge, ignoring a blank name', () => {
        store({ secret: FIRST, label: 'Kitchen' }, { secret: SECOND, label: 'Office' });
        const { result } = renderHook(() => useGaugeLinks());
        act(() => result.current.rename(SECOND, '  Boat house '));
        act(() => result.current.rename(FIRST, '   '));
        expect(stored()).toEqual([
            { secret: FIRST, label: 'Kitchen' },
            { secret: SECOND, label: 'Boat house' },
        ]);
        expect(result.current.gauges).toEqual(stored());
    });

    it('selects another gauge, or none, when the selected one is removed', () => {
        store({ secret: FIRST, label: 'Kitchen' }, { secret: SECOND, label: 'Office' });
        open(`/#d=${SECOND}`);
        const { result } = renderHook(() => useGaugeLinks());

        act(() => result.current.remove(SECOND));
        expect(result.current.selected).toEqual({ secret: FIRST, label: 'Kitchen' });
        expect(result.current.notice).toBeNull();
        expect(stored()).toEqual([{ secret: FIRST, label: 'Kitchen' }]);

        act(() => result.current.remove(FIRST));
        expect(result.current.gauges).toEqual([]);
        expect(result.current.selected).toBeNull();
        expect(stored()).toEqual([]);
    });

    it('does not undo what another tab stored', () => {
        store({ secret: FIRST, label: 'Kitchen' });
        const { result } = renderHook(() => useGaugeLinks());
        store({ secret: FIRST, label: 'Kitchen' }, { secret: SECOND, label: 'Office' });
        act(() => result.current.rename(FIRST, 'Galley'));
        expect(stored()).toEqual([
            { secret: FIRST, label: 'Galley' },
            { secret: SECOND, label: 'Office' },
        ]);
    });

    describe('with the Next router, which keeps its own copy of the address', () => {
        // What app-router.js does: it reads the address when it first renders,
        // its effect (after ours, as our parent) patches replaceState to keep
        // its copy up to date, and it ignores calls whose state has __NA.
        let routerUrl = '';
        const original = window.history.replaceState;
        const here = () => window.location.pathname + window.location.search + window.location.hash;

        function Router({ children }: { children: ReactNode }) {
            const [initial] = useState(here);
            useLayoutEffect(() => {
                routerUrl = initial;
                original.call(window.history, { __NA: true }, '', initial);
            }, [initial]);
            useEffect(() => {
                window.history.replaceState = (state, unused, url) => {
                    if (state?.__NA) return original.call(window.history, state, unused, url);
                    routerUrl = String(url);
                    original.call(window.history, { ...state, __NA: true }, unused, url);
                };
                return () => {
                    window.history.replaceState = original;
                };
            }, []);
            return children;
        }

        const wrappers: [string, FC<{ children: ReactNode }>][] = [
            ['normal mode', Router],
            ['strict mode', ({ children }) => <StrictMode><Router>{children}</Router></StrictMode>],
        ];

        beforeEach(() => jest.useFakeTimers());
        afterEach(() => jest.useRealTimers());

        it.each(wrappers)('takes the link out of the router too, in %s', (_mode, wrapper) => {
            open(`/tides?units=ft#d=${FIRST}`);
            renderHook(() => useGaugeLinks(), { wrapper });
            expect(here()).toBe('/tides?units=ft');
            act(() => jest.runAllTimers());
            expect(routerUrl).toBe('/tides?units=ft');
            expect(here()).toBe('/tides?units=ft');
        });

        it('keeps an address that changed in the meantime', () => {
            open(`/#d=${FIRST}`);
            renderHook(() => useGaugeLinks(), { wrapper: Router });
            original.call(window.history, null, '', '/other?a=1#about');
            act(() => jest.runAllTimers());
            expect(here()).toBe('/other?a=1#about');
            expect(routerUrl).toBe('/other?a=1#about');
        });

        it('still links a gauge whose link was opened in the meantime', () => {
            open(`/#d=${FIRST}`);
            const { result } = renderHook(() => useGaugeLinks(), { wrapper: Router });
            original.call(window.history, null, '', `/#d=${SECOND}`);
            act(() => jest.runAllTimers());
            act(() => {
                window.dispatchEvent(new HashChangeEvent('hashchange'));
            });
            expect(result.current.gauges.map((gauge) => gauge.secret)).toEqual([FIRST, SECOND]);
            expect(result.current.selected?.secret).toBe(SECOND);
            expect(here()).toBe('/');
            expect(routerUrl).toBe('/');
        });

        it('does nothing later once unmounted', () => {
            open(`/#d=${FIRST}`);
            const { unmount } = renderHook(() => useGaugeLinks());
            unmount();
            expect(jest.getTimerCount()).toBe(0);
        });

        it('leaves the address alone when there was no link', () => {
            const replace = jest.spyOn(window.history, 'replaceState');
            renderHook(() => useGaugeLinks());
            act(() => jest.runAllTimers());
            expect(replace).not.toHaveBeenCalled();
        });
    });

    it('says a stored gauge is linked even when the browser cannot store more', () => {
        store({ secret: FIRST, label: 'Kitchen' });
        refuseToStore();
        open(`/#d=${FIRST}`);
        const { result } = renderHook(() => useGaugeLinks());
        expect(result.current.notice).toEqual(LINKED);
        expect(result.current.selected).toEqual({ secret: FIRST, label: 'Kitchen' });

        // One that isn't stored is still reported, and doesn't change the answer for the first.
        follow(SECOND);
        expect(result.current.notice).toEqual(FORGETFUL);
        follow(SECOND);
        expect(result.current.notice).toEqual(FORGETFUL);
        follow(FIRST);
        expect(result.current.notice).toEqual(LINKED);
        expect(result.current.gauges).toHaveLength(2);
    });
});
