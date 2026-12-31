import { searchPlaces } from '../placeSearch';

const feature = (coordinates: unknown, properties: unknown) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates },
    properties,
});
const CHATHAM = feature([-69.96, 41.68], {
    name: 'Chatham', county: 'Barnstable', state: 'Massachusetts', country: 'United States', osm_id: 1,
});

const fetchMock = jest.fn();
const answer = (body: unknown, ok = true) =>
    fetchMock.mockResolvedValue({ ok, status: ok ? 200 : 503, json: async () => body });
/** Like fetch, never answers but gives up when told to. */
const neverAnswer = () => fetchMock.mockImplementation((_url: string, { signal }: RequestInit) =>
    new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('aborted')));
    }));

const realFetch = globalThis.fetch;
beforeEach(() => {
    fetchMock.mockReset();
    globalThis.fetch = fetchMock;
});
afterEach(() => {
    jest.useRealTimers();
    globalThis.fetch = realFetch;
});

describe('searchPlaces', () => {
    it('asks Photon for the encoded text and nothing else', async () => {
        answer({ features: [] });
        await searchPlaces("  St. John's & Bay ");
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock.mock.calls[0][0])
            .toBe("https://photon.komoot.io/api/?limit=20&lang=en&q=St.%20John's%20%26%20Bay");
    });

    it('reads longitude first', async () => {
        answer({ features: [CHATHAM] });
        expect(await searchPlaces('Chatham')).toEqual([
            { label: 'Chatham, Barnstable, Massachusetts, United States', lat: 41.68, lon: -69.96 },
        ]);
    });

    it('leaves repeats, blanks and anything but text out of the label', async () => {
        answer({
            features: [feature([-71, 42], {
                name: 'Boston', city: 'Boston', county: ' ', state: { a: 1 }, country: 'United States',
            })],
        });
        expect((await searchPlaces('Boston'))[0].label).toBe('Boston, United States');
    });

    it.each<[string, unknown]>([
        ['text for coordinates', feature(['-70', '41'], { name: 'X' })],
        ['a latitude out of range', feature([-70, 91], { name: 'X' })],
        ['a longitude out of range', feature([181, 41], { name: 'X' })],
        ['a missing latitude', feature([-70], { name: 'X' })],
        ['no coordinates', feature(undefined, { name: 'X' })],
        ['no geometry', { properties: { name: 'X' } }],
        ['no properties', feature([-70, 41], undefined)],
        ['nothing to call it', feature([-70, 41], { osm_id: 2 })],
        ['null', null],
    ])('skips a place with %s', async (_name, bad) => {
        answer({ features: [bad, CHATHAM] });
        expect((await searchPlaces('x')).map(({ lat }) => lat)).toEqual([41.68]);
    });

    it('never returns more than five', async () => {
        answer({ features: Array.from({ length: 9 }, (_, i) => feature([-70, i], { name: `Place ${i}` })) });
        expect((await searchPlaces('x')).map(({ lat }) => lat)).toEqual([0, 1, 2, 3, 4]);
    });

    it('lists each label once, keeping the first', async () => {
        answer({
            features: [
                feature([-64.7, 18.3], { name: 'Saint John', countrycode: 'US' }),
                feature([-64.8, 18.4], { name: 'Saint John', countrycode: 'US' }),
                CHATHAM,
            ],
        });
        expect((await searchPlaces('x')).map(({ lat }) => lat)).toEqual([18.3, 41.68]);
    });

    it('lists US places first, even ones far down, and otherwise keeps the order', async () => {
        const at = (name: string, countrycode?: unknown) => feature([-70, 41], { name, countrycode });
        answer({
            features: [
                at('Kent', 'GB'), at('Georgia', 'US'), at('None'), at('Odd', ['US']),
                at('Ontario', 'CA'), at('Lower', 'us'), at('Carolina', 'US'), at('Massachusetts', 'US'),
            ],
        });
        expect((await searchPlaces('x')).map(({ label }) => label))
            .toEqual(['Georgia', 'Carolina', 'Massachusetts', 'Kent', 'None']);
    });

    it('sends nothing for blank text', async () => {
        expect(await searchPlaces('  ')).toEqual([]);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each<[string, () => void]>([
        ['an error status', () => answer({ features: [] }, false)],
        ['a network failure', () => fetchMock.mockRejectedValue(new TypeError('down'))],
        ['no features', () => answer({ message: 'busy' })],
        ['features that are not a list', () => answer({ features: 'x' })],
        ['null', () => answer(null)],
    ])('throws on %s', async (_name, prepare) => {
        prepare();
        await expect(searchPlaces('x')).rejects.toThrow();
    });

    it('gives up after 10 seconds', async () => {
        jest.useFakeTimers();
        neverAnswer();
        const failed = jest.fn();
        const search = searchPlaces('x').catch(failed);
        await jest.advanceTimersByTimeAsync(9_900);
        expect(failed).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(200);
        await search;
        expect(failed).toHaveBeenCalled();
    });

    it('stops when the caller does', async () => {
        neverAnswer();
        const controller = new AbortController();
        const search = searchPlaces('x', controller.signal);
        controller.abort();
        await expect(search).rejects.toThrow();
        await expect(searchPlaces('x', controller.signal)).rejects.toThrow();
    });
});
