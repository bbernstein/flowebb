'use client';

import { useLayoutEffect, useState } from 'react';

/**
 * The element's width in px, tracked with ResizeObserver when the browser has
 * it. Falls back to a one-time `clientWidth` read, then to `fallback`.
 */
export function useElementWidth(el: HTMLElement | null, fallback = 800): number {
    const [width, setWidth] = useState(fallback);
    useLayoutEffect(() => {
        if (!el) return;
        const measure = () => setWidth(el.clientWidth || fallback);
        measure();
        if (typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
    }, [el, fallback]);
    return width;
}
