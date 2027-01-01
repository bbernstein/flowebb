'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { parseGaugeHash } from '@/utils/gaugeLink';
import { Gauge, gaugeStorage } from '@/utils/gaugeStorage';

export interface GaugeNotice {
    severity: 'success' | 'error';
    text: string;
}

const LINKED: GaugeNotice = { severity: 'success', text: 'Your gauge is linked' };
const INCOMPLETE: GaugeNotice = {
    severity: 'error',
    text: "This gauge link isn't complete. Scan the code on the gauge again.",
};
const NOT_REMEMBERED: GaugeNotice = {
    severity: 'error',
    text: "This browser can't remember the gauge. Try without private browsing.",
};

// "My gauge" counts as number 1.
const labelFor = (number: number) => (number === 1 ? 'My gauge' : `Gauge ${number}`);

function newLabel(gauges: Gauge[]): string {
    let number = 1;
    while (gauges.some((gauge) => gauge.label === labelFor(number))) number++;
    return labelFor(number);
}

/**
 * The tide gauges linked to this browser. Opening a gauge's link adds it, and
 * the link is taken out of the address bar as soon as it has been read. Call
 * this from a component that stays mounted: if the browser can't store
 * anything, this hook is all that remembers the gauges.
 */
export function useGaugeLinks() {
    // Empty until mounted, so the first render matches the exported HTML.
    const [gauges, setGauges] = useState<Gauge[]>([]);
    const [selectedSecret, setSelectedSecret] = useState<string | null>(null);
    const [notice, setNotice] = useState<GaugeNotice | null>(null);
    // The list the browser refused to store, if it did.
    const unsaved = useRef<Gauge[] | null>(null);
    // True until Next's router has been told that the link left the address bar.
    const routerHasLink = useRef(false);

    // Read afresh before each change, so another tab's gauges are not lost.
    const read = useCallback(() => unsaved.current ?? gaugeStorage.get(), []);

    const write = useCallback((next: Gauge[]) => {
        unsaved.current = gaugeStorage.set(next) ? null : next;
        setGauges(next);
    }, []);

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined;

        // Next's router copies the address when it first renders, link included,
        // and writes its copy back on later updates. It only notices a
        // replaceState made after its own effect has run, which is after this
        // one, and without its private state (__NA), hence the timer and the null.
        const updateRouterLater = () => {
            routerHasLink.current = true;
            clearTimeout(timer);
            timer = setTimeout(() => {
                openLink(); // in case another link has arrived since
                clearTimeout(timer);
                routerHasLink.current = false;
                const { pathname, search, hash } = window.location;
                window.history.replaceState(null, '', pathname + search + hash);
            });
        };

        const openLink = () => {
            const { pathname, search, hash } = window.location;
            const link = parseGaugeHash(hash);
            if (link.kind === 'none') return;
            window.history.replaceState(window.history.state, '', pathname + search);
            updateRouterLater();

            if (link.kind === 'bad') {
                setNotice(INCOMPLETE);
                return;
            }
            const known = read();
            const isKnown = known.some((gauge) => gauge.secret === link.secret);
            if (isKnown && !unsaved.current) {
                setGauges(known);
            } else {
                write(isKnown ? known : [...known, { secret: link.secret, label: newLabel(known) }]);
            }
            setSelectedSecret(link.secret);
            const isStored = gaugeStorage.get().some((gauge) => gauge.secret === link.secret);
            setNotice(isStored ? LINKED : NOT_REMEMBERED);
        };

        setGauges(read());
        openLink();
        // Strict mode runs this effect twice, and its cleanup stops the timer.
        if (routerHasLink.current) updateRouterLater();
        // A link opened in a tab that already has the site only changes the hash.
        window.addEventListener('hashchange', openLink);
        return () => {
            clearTimeout(timer);
            window.removeEventListener('hashchange', openLink);
        };
    }, [read, write]);

    const select = useCallback((secret: string) => setSelectedSecret(secret), []);

    const rename = useCallback((secret: string, label: string) => {
        const name = label.trim();
        if (!name) return;
        // Reading the list afresh can add a gauge linked in another tab, which would
        // otherwise be selected instead.
        setSelectedSecret(secret);
        write(read().map((gauge) => (gauge.secret === secret ? { secret, label: name } : gauge)));
    }, [read, write]);

    const remove = useCallback((secret: string) => {
        write(read().filter((gauge) => gauge.secret !== secret));
        setNotice(null);
    }, [read, write]);

    // Otherwise the one linked last. After "Make a new private link" on a gauge, the
    // older entry is dead: the site can still send to it, but no gauge reads it.
    const selected = gauges.find((gauge) => gauge.secret === selectedSecret)
        ?? gauges[gauges.length - 1]
        ?? null;

    return { gauges, selected, notice, select, rename, remove };
}
