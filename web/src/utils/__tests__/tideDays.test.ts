import {
    addDays,
    chunkRequest,
    completeSeedDays,
    dataSignature,
    dayKeyAt,
    dayKeyOf,
    dayKeysBetween,
    DayData,
    mergeDay,
    planChunks,
    splitByDay,
    stationMidnightOf,
    stationNoonOf,
} from '../tideDays';

const springForward = Date.parse('2027-03-14T07:00:00Z');
const springOffset = (t: number) => (t < springForward ? -18000 : -14400);

const pred = (timestamp: number, localTime: string, height = 1) => ({ timestamp, localTime, height });

describe('day keys', () => {
    it('dayKeyOf takes the date part of localTime', () => {
        expect(dayKeyOf('2027-03-14T01:54:00')).toBe('2027-03-14');
    });

    it('dayKeyAt applies the station offset across the date line', () => {
        expect(dayKeyAt(Date.parse('2027-01-10T03:00:00Z'), () => -18000)).toBe('2027-01-09');
    });

    it('addDays crosses month and year boundaries', () => {
        expect(addDays('2027-02-27', 2)).toBe('2027-03-01');
        expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    });

    it('dayKeysBetween is inclusive', () => {
        expect(dayKeysBetween('2027-02-27', '2027-03-01')).toEqual(['2027-02-27', '2027-02-28', '2027-03-01']);
        expect(dayKeysBetween('2027-01-01', '2027-01-01')).toEqual(['2027-01-01']);
    });
});

describe('stationMidnightOf', () => {
    it('uses EST on the spring-forward day', () => {
        expect(stationMidnightOf('2027-03-14', springOffset)).toBe(Date.parse('2027-03-14T05:00:00Z'));
    });

    it('uses EDT the day after', () => {
        expect(stationMidnightOf('2027-03-15', springOffset)).toBe(Date.parse('2027-03-15T04:00:00Z'));
    });
});

describe('stationNoonOf', () => {
    it('is 12:00 station wall clock', () => {
        expect(stationNoonOf('2027-01-10', () => 0)).toBe(Date.parse('2027-01-10T12:00:00Z'));
        expect(stationNoonOf('2027-01-10', () => -18000)).toBe(Date.parse('2027-01-10T17:00:00Z'));
        expect(stationNoonOf('2027-01-10', () => 36000)).toBe(Date.parse('2027-01-10T02:00:00Z'));
    });

    it('uses the offset in effect at noon on DST days', () => {
        expect(stationNoonOf('2027-03-13', springOffset)).toBe(Date.parse('2027-03-13T17:00:00Z'));
        expect(stationNoonOf('2027-03-14', springOffset)).toBe(Date.parse('2027-03-14T16:00:00Z'));
    });
});

describe('splitByDay', () => {
    it('keeps spring-forward points on their local date', () => {
        const a = pred(Date.parse('2027-03-14T06:54:00Z'), '2027-03-14T01:54:00');
        const b = pred(Date.parse('2027-03-14T07:00:00Z'), '2027-03-14T03:00:00');
        const days = splitByDay([b, a], []);
        expect([...days.keys()]).toEqual(['2027-03-14']);
        expect(days.get('2027-03-14')!.predictions).toEqual([a, b]);
    });

    it('keeps both fall-back 01:xx points on the same date, sorted by timestamp', () => {
        const edt = pred(Date.parse('2027-11-07T05:54:00Z'), '2027-11-07T01:54:00');
        const est = pred(Date.parse('2027-11-07T06:00:00Z'), '2027-11-07T01:00:00');
        const days = splitByDay([est, edt], []);
        expect([...days.keys()]).toEqual(['2027-11-07']);
        expect(days.get('2027-11-07')!.predictions).toEqual([edt, est]);
    });

    it('splits extremes and predictions into the same day map', () => {
        const ex = { type: 'HIGH' as const, timestamp: 2, localTime: '2027-01-02T00:00:00', height: 3 };
        const days = splitByDay([pred(1, '2027-01-01T00:00:00')], [ex]);
        expect(days.get('2027-01-01')!.extremes).toEqual([]);
        expect(days.get('2027-01-02')!.extremes).toEqual([ex]);
        expect(days.get('2027-01-02')!.predictions).toEqual([]);
    });
});

describe('completeSeedDays', () => {
    const empty: DayData = { predictions: [], extremes: [] };
    it('returns keys strictly between first and last', () => {
        const m = new Map([['2027-01-01', empty], ['2027-01-02', empty], ['2027-01-03', empty]]);
        expect(completeSeedDays(m)).toEqual(['2027-01-02']);
    });
    it('returns nothing for a single key', () => {
        expect(completeSeedDays(new Map([['2027-01-01', empty]]))).toEqual([]);
    });
});

describe('planChunks', () => {
    it('groups consecutive days and splits at gaps', () => {
        expect(planChunks(['2027-01-01', '2027-01-02', '2027-01-05'])).toEqual([
            { startKey: '2027-01-01', endKey: '2027-01-02' },
            { startKey: '2027-01-05', endKey: '2027-01-05' },
        ]);
    });
    it('caps chunks at 7 days', () => {
        const keys = dayKeysBetween('2027-01-01', '2027-01-10');
        expect(planChunks(keys)).toEqual([
            { startKey: '2027-01-01', endKey: '2027-01-07' },
            { startKey: '2027-01-08', endKey: '2027-01-10' },
        ]);
    });
    it('sorts unsorted input and handles empty', () => {
        expect(planChunks(['2027-01-02', '2027-01-01'])).toEqual([{ startKey: '2027-01-01', endKey: '2027-01-02' }]);
        expect(planChunks([])).toEqual([]);
    });
});

describe('chunkRequest', () => {
    it('ends at midnight after the last day', () => {
        expect(chunkRequest({ startKey: '2027-01-01', endKey: '2027-01-07' })).toEqual({
            startDateTime: '2027-01-01T00:00:00',
            endDateTime: '2027-01-08T00:00:00',
        });
    });
});

describe('mergeDay', () => {
    it('returns b (sorted) when a is undefined', () => {
        const b: DayData = { predictions: [pred(2, 'x'), pred(1, 'x')], extremes: [] };
        expect(mergeDay(undefined, b).predictions.map(p => p.timestamp)).toEqual([1, 2]);
    });
    it('de-duplicates by timestamp, b wins, sorted', () => {
        const a: DayData = { predictions: [pred(3, 'x', 1), pred(1, 'x', 1)], extremes: [] };
        const b: DayData = { predictions: [pred(2, 'x', 2), pred(3, 'x', 9)], extremes: [] };
        const m = mergeDay(a, b);
        expect(m.predictions.map(p => [p.timestamp, p.height])).toEqual([[1, 1], [2, 2], [3, 9]]);
    });
    it('merges extremes too', () => {
        const e = (t: number, h: number) => ({ type: 'LOW' as const, timestamp: t, localTime: 'x', height: h });
        const m = mergeDay({ predictions: [], extremes: [e(1, 1)] }, { predictions: [], extremes: [e(1, 2), e(0, 0)] });
        expect(m.extremes.map(x => [x.timestamp, x.height])).toEqual([[0, 0], [1, 2]]);
    });
});

describe('dataSignature', () => {
    const base = (): DayData => ({
        predictions: [pred(0, 'a', 1), pred(1000, 'b', 2), pred(2000, 'c', 3)],
        extremes: [{ type: 'HIGH', timestamp: 1000, localTime: 'b', height: 2 }],
    });

    it('is equal for equal content in different objects', () => {
        expect(dataSignature(base())).toBe(dataSignature(base()));
    });

    it('changes when one middle height changes, with the same count and endpoints', () => {
        const d = base();
        d.predictions[1] = { ...d.predictions[1], height: 2.01 };
        expect(dataSignature(d)).not.toBe(dataSignature(base()));
    });

    it('changes when a middle timestamp moves', () => {
        const d = base();
        d.predictions[1] = { ...d.predictions[1], timestamp: 1001 };
        expect(dataSignature(d)).not.toBe(dataSignature(base()));
    });

    it('changes when an extreme height or type changes', () => {
        const h = base();
        h.extremes[0] = { ...h.extremes[0], height: 2.5 };
        const t = base();
        t.extremes[0] = { ...t.extremes[0], type: 'LOW' };
        expect(dataSignature(h)).not.toBe(dataSignature(base()));
        expect(dataSignature(t)).not.toBe(dataSignature(base()));
        expect(dataSignature(t)).not.toBe(dataSignature(h));
    });

    it('distinguishes empty from non-empty data', () => {
        expect(dataSignature({ predictions: [], extremes: [] })).not.toBe(dataSignature(base()));
    });
});
