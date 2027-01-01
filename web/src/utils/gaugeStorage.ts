import { isGaugeSecret } from './gaugeLink';

export interface Gauge {
    secret: string;
    label: string;
}

const GAUGES_KEY = 'gauges';

const isGauge = (value: unknown): value is Gauge => {
    const gauge = value as Partial<Gauge> | null;
    return isGaugeSecret(gauge?.secret) && typeof gauge?.label === 'string';
};

// Reading or writing localStorage can throw when the browser blocks it or is
// full, so neither call lets that reach the page.
export const gaugeStorage = {
    get: (): Gauge[] => {
        if (typeof window === 'undefined') return [];

        try {
            const parsed: unknown = JSON.parse(localStorage.getItem(GAUGES_KEY) ?? '[]');
            if (!Array.isArray(parsed)) return [];
            // The secret identifies a gauge, so only its first entry counts.
            const seen = new Set<string>();
            return parsed.filter(isGauge).filter(({ secret }) => !seen.has(secret) && seen.add(secret));
        } catch {
            return [];
        }
    },

    /** False if the browser can't store them. */
    set: (gauges: Gauge[]): boolean => {
        if (typeof window === 'undefined') return false;

        try {
            localStorage.setItem(GAUGES_KEY, JSON.stringify(gauges));
            return true;
        } catch {
            return false;
        }
    }
};
