/** A town or place that a search found. */
export interface Place {
    label: string;
    lat: number;
    lon: number;
}

const SEARCH_URL = 'https://photon.komoot.io/api/';
const MAX_PLACES = 5;
const TIMEOUT_MS = 10_000;
const LABEL_PARTS = ['name', 'city', 'county', 'state', 'country'];

const isWithin = (value: unknown, limit: number): value is number =>
    typeof value === 'number' && Math.abs(value) <= limit;

/** Reads one GeoJSON feature, or returns null if it isn't a usable place. */
function toPlace(feature: unknown): Place | null {
    const { geometry, properties } = (feature ?? {}) as {
        geometry?: { coordinates?: unknown };
        properties?: Record<string, unknown>;
    };
    const coordinates = geometry?.coordinates;
    if (!Array.isArray(coordinates)) return null;
    const [lon, lat]: unknown[] = coordinates;
    if (!isWithin(lat, 90) || !isWithin(lon, 180)) return null;

    const parts = LABEL_PARTS
        .map((part) => properties?.[part])
        .filter((value): value is string => typeof value === 'string' && value.trim() !== '');
    if (parts.length === 0) return null;
    return { label: [...new Set(parts)].join(', '), lat, lon };
}

/**
 * Finds towns and places with Photon, a free OpenStreetMap search. Sends the
 * text and nothing else, so never add the visitor's location. Throws if the
 * search fails, takes more than 10 seconds or is stopped through `signal`.
 */
export async function searchPlaces(text: string, signal?: AbortSignal): Promise<Place[]> {
    const query = text.trim();
    if (!query) return [];

    // Not AbortSignal.any or timeout, which older browsers don't have.
    const controller = new AbortController();
    const stop = () => controller.abort();
    const timer = setTimeout(stop, TIMEOUT_MS);
    signal?.addEventListener('abort', stop);
    try {
        if (signal?.aborted) throw new Error('Place search was stopped');
        const response = await fetch(
            `${SEARCH_URL}?limit=${MAX_PLACES}&lang=en&q=${encodeURIComponent(query)}`,
            { signal: controller.signal }
        );
        if (!response.ok) throw new Error(`Place search answered ${response.status}`);
        const body = await response.json() as { features?: unknown } | null;
        if (!Array.isArray(body?.features)) throw new Error('Place search answered without places');
        return body.features
            .map(toPlace)
            .filter((place): place is Place => place !== null)
            .slice(0, MAX_PLACES);
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', stop);
    }
}
