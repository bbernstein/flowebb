import { gaugeStorage } from '../gaugeStorage';

const SECRET = 'AAECAwQFBgcICQoLDA0ODw';

afterEach(() => {
    jest.restoreAllMocks();
    localStorage.clear();
});

describe('gaugeStorage', () => {
    it('stores and retrieves gauges under the gauges key', () => {
        const gauges = [{ secret: SECRET, label: 'My gauge' }];
        expect(gaugeStorage.set(gauges)).toBe(true);
        expect(JSON.parse(localStorage.getItem('gauges') as string)).toEqual(gauges);
        expect(gaugeStorage.get()).toEqual(gauges);
    });

    it('returns an empty list when nothing is stored', () => {
        expect(gaugeStorage.get()).toEqual([]);
    });

    it.each([
        ['broken JSON', 'not json'],
        ['an object', '{}'],
        ['null', 'null'],
        ['a number', '42'],
    ])('returns an empty list for %s', (_label, raw) => {
        localStorage.setItem('gauges', raw);
        expect(gaugeStorage.get()).toEqual([]);
    });

    it('drops entries that are not a gauge', () => {
        const good = { secret: SECRET, label: 'Kitchen' };
        localStorage.setItem('gauges', JSON.stringify([
            null,
            'text',
            { secret: 'short', label: 'Short' },
            { label: 'No secret' },
            { secret: SECRET },
            good,
        ]));
        expect(gaugeStorage.get()).toEqual([good]);
    });

    it('keeps only the first entry for each secret', () => {
        const first = { secret: SECRET, label: 'Kitchen' };
        const other = { secret: 'EBESExQVFhcYGRobHB0eHw', label: 'Office' };
        localStorage.setItem('gauges', JSON.stringify([
            { secret: SECRET }, // not a gauge, so it doesn't count as the first
            first,
            other,
            { secret: SECRET, label: 'Again' },
        ]));
        expect(gaugeStorage.get()).toEqual([first, other]);
    });

    it('returns an empty list when the browser refuses to read', () => {
        jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('blocked');
        });
        expect(gaugeStorage.get()).toEqual([]);
    });

    it('returns false when the browser refuses to store', () => {
        jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('full');
        });
        expect(gaugeStorage.set([{ secret: SECRET, label: 'My gauge' }])).toBe(false);
    });
});
