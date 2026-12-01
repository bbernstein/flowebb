import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import {
    formatDisplayDateTime,
    formatDisplayTime,
    formatStationDateTime,
    formatStationTime,
    formatTime,
    getStationDayBounds,
    offsetFromLocalTime,
    buildOffsetLookup,
    lookupFromSortedEntries,
    offsetEntriesOf
} from '../dateTime';

describe('datetime utilities', () => {
    // Helper function to create a fixed timestamp
    const createTimestamp = (date: string): number => new Date(date).getTime();

    describe('formatTime', () => {
        it('formats time with timezone offset', () => {
            const timestamp = createTimestamp('2024-01-01T12:00:00Z');
            const result = formatTime(timestamp, -28800); // -8 hours (PST)
            expect(result).toBe('04:00 AM');
        });
    });

    describe('formatStationTime', () => {
        it('formats time with offset', () => {
            const timestamp = createTimestamp('2024-01-01T12:00:00Z');
            const result = formatStationTime(timestamp, -28800);
            expect(result).toBe('04:00 AM');
        });

        it('handles null offset', () => {
            const timestamp = createTimestamp('2024-01-01T12:00:00Z');
            const result = formatStationTime(timestamp, null);
            expect(result).toBeDefined();
        });
    });

    describe('formatStationDateTime', () => {
        it('formats date and time with offset', () => {
            const timestamp = createTimestamp('2024-01-01T12:00:00Z');
            const result = formatStationDateTime(timestamp, -28800);
            expect(result).toBe('Mon, Jan 01, 04:00 AM');
        });

        it('handles null offset', () => {
            const timestamp = createTimestamp('2024-01-01T12:00:00Z');
            const result = formatStationDateTime(timestamp, null);
            expect(result).toBeDefined();
        });
    });

    describe('getStationDayBounds', () => {
        it('returns correct day bounds for PST', () => {
            const timestamp = createTimestamp('2024-01-01T12:00:00Z');
            const offsetSeconds = -28800; // PST (-8 hours)
            const bounds = getStationDayBounds(timestamp, offsetSeconds);

            expect(bounds.startOfDay).toBeDefined();
            expect(bounds.endOfDay).toBeDefined();
            expect(bounds.startDateTime).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
            expect(bounds.endDateTime).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
        });
    });

    describe('getStationDayBounds is independent of the browser timezone', () => {
        // Jest hands tests a copy of process.env, so assigning process.env.TZ in a
        // test never reaches the JS engine. Instead, run the real module source in a
        // child Node process whose TZ is set, and read the results back as JSON.
        const sourcePath = path.resolve(__dirname, '../dateTime.tsx');
        const runUnderZone = (zone: string, inputs: Array<[number, number]>) => {
            const script = `
                const ts = require('typescript');
                const src = require('fs').readFileSync(process.argv[1], 'utf8');
                const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } });
                const m = { exports: {} };
                new Function('module', 'exports', out.outputText)(m, m.exports);
                const inputs = JSON.parse(process.argv[2]);
                console.log(JSON.stringify({
                    tzOffset: new Date('2024-01-01T12:00:00Z').getTimezoneOffset(),
                    results: inputs.map(([t, o]) => {
                        const b = m.exports.getStationDayBounds(t, o);
                        return {
                            startDateTime: b.startDateTime,
                            endDateTime: b.endDateTime,
                            startOfDay: b.startOfDay.toISOString(),
                            spanMs: b.endOfDay.getTime() - b.startOfDay.getTime(),
                        };
                    }),
                }));
            `;
            const stdout = execFileSync(
                process.execPath,
                ['-e', script, sourcePath, JSON.stringify(inputs)],
                { env: { ...process.env, TZ: zone }, cwd: path.resolve(__dirname, '../../..'), encoding: 'utf8' }
            );
            return JSON.parse(stdout) as {
                tzOffset: number;
                results: Array<{ startDateTime: string; endDateTime: string; startOfDay: string; spanMs: number }>;
            };
        };

        const zones: Array<[string, number]> = [
            ['UTC', 0],
            ['America/Los_Angeles', 480],
            ['Asia/Kolkata', -330],
            ['Pacific/Kiritimati', -840],
        ];

        // [label, timestamp, offsetSeconds, startDateTime, endDateTime, startOfDay ISO]
        const cases: Array<[string, string, number, string, string, string]> = [
            ['a: PST midday', '2024-01-01T12:00:00Z', -28800, '2023-12-31T12:00:00', '2024-01-02T12:00:00', '2023-12-31T20:00:00.000Z'],
            ['b: station day differs from UTC day', '2024-01-01T03:00:00Z', -28800, '2023-12-30T12:00:00', '2024-01-01T12:00:00', '2023-12-30T20:00:00.000Z'],
            ['c: half-hour offset (India)', '2024-01-01T20:00:00Z', 19800, '2024-01-01T12:00:00', '2024-01-03T12:00:00', '2024-01-01T06:30:00.000Z'],
            ['d: US DST-change date', '2024-03-10T12:00:00Z', -18000, '2024-03-09T12:00:00', '2024-03-11T12:00:00', '2024-03-09T17:00:00.000Z'],
            ['e: exactly station midnight', '2024-01-01T08:00:00Z', -28800, '2023-12-31T12:00:00', '2024-01-02T12:00:00', '2023-12-31T20:00:00.000Z'],
        ];

        it('has the source file the child process loads', () => {
            expect(fs.existsSync(sourcePath)).toBe(true);
        });

        describe.each(zones)('browser zone %s', (zone, expectedOffsetMinutes) => {
            const run = runUnderZone(zone, cases.map(([, ts, offset]) => [new Date(ts).getTime(), offset]));

            it('actually applied the browser zone', () => {
                expect(run.tzOffset).toBe(expectedOffsetMinutes);
            });

            it.each(cases.map((c, i) => [c[0], c, i] as const))('%s', (_name, [label, , , start, end, startIso], i) => {
                const r = run.results[i];
                expect({ label, startDateTime: r.startDateTime, endDateTime: r.endDateTime, startOfDay: r.startOfDay })
                    .toEqual({ label, startDateTime: start, endDateTime: end, startOfDay: startIso });
                expect(r.spanMs).toBe(48 * 3600 * 1000);
            });
        });
    });

    describe('offsetFromLocalTime', () => {
        const ts = (iso: string) => new Date(iso).getTime();

        it('derives the offset in seconds from localTime and timestamp', () => {
            expect(offsetFromLocalTime('2027-03-14T01:54:00', ts('2027-03-14T06:54:00Z'))).toBe(-18000); // EST
            expect(offsetFromLocalTime('2027-03-14T03:00:00', ts('2027-03-14T07:00:00Z'))).toBe(-14400); // EDT
            expect(offsetFromLocalTime('2024-01-01T17:30:00', ts('2024-01-01T12:00:00Z'))).toBe(19800); // +05:30
        });

        it('accepts localTime without seconds', () => {
            expect(offsetFromLocalTime('2024-01-01T07:00', ts('2024-01-01T12:00:00Z'))).toBe(-18000);
        });

        it('returns null for unparseable input', () => {
            expect(offsetFromLocalTime('garbage', ts('2024-01-01T12:00:00Z'))).toBeNull();
            expect(offsetFromLocalTime('', ts('2024-01-01T12:00:00Z'))).toBeNull();
        });

        it('returns null when the timestamp is not finite', () => {
            expect(offsetFromLocalTime('2024-01-01T12:00:00', NaN)).toBeNull();
        });

        it('returns null for out-of-range fields that Date.UTC would roll over', () => {
            expect(offsetFromLocalTime('2027-13-14T03:00:00', Date.parse('2027-03-14T07:00:00Z'))).toBeNull();
        });

        it('returns null when the offset is beyond +14h or -12h', () => {
            const t = ts('2024-01-01T00:00:00Z');
            expect(offsetFromLocalTime('2024-01-01T15:00:00', t)).toBeNull();
            expect(offsetFromLocalTime('2023-12-31T11:59:00', t)).toBeNull();
        });

        it('accepts the boundary offsets +14h and -12h', () => {
            const t = ts('2024-01-01T00:00:00Z');
            expect(offsetFromLocalTime('2024-01-01T14:00:00', t)).toBe(50400);
            expect(offsetFromLocalTime('2023-12-31T12:00:00', t)).toBe(-43200);
        });
    });

    describe('buildOffsetLookup', () => {
        const ts = (iso: string) => new Date(iso).getTime();
        const pts = [
            { timestamp: ts('2027-03-14T07:00:00Z'), localTime: '2027-03-14T03:00:00' },
            { timestamp: ts('2027-03-14T06:54:00Z'), localTime: '2027-03-14T01:54:00' },
            { timestamp: ts('2027-03-14T07:06:00Z'), localTime: 'bad' }, // skipped
        ];

        it('returns the nearest point offset across a DST change, given unsorted points', () => {
            const at = buildOffsetLookup(pts, -99);
            expect(at(ts('2027-03-14T06:54:00Z'))).toBe(-18000);
            expect(at(ts('2027-03-14T06:56:00Z'))).toBe(-18000);
            expect(at(ts('2027-03-14T06:58:00Z'))).toBe(-14400);
            expect(at(ts('2027-03-14T00:00:00Z'))).toBe(-18000);
            expect(at(ts('2027-03-15T00:00:00Z'))).toBe(-14400);
        });

        it('uses the earlier point on a tie', () => {
            const at = buildOffsetLookup(pts, -99);
            expect(at(ts('2027-03-14T06:57:00Z'))).toBe(-18000);
        });

        it('returns the fallback when there are no usable points', () => {
            expect(buildOffsetLookup([], -18000)(0)).toBe(-18000);
            expect(buildOffsetLookup([{ timestamp: 0, localTime: 'x' }], -18000)(0)).toBe(-18000);
        });
    });

    describe('offsetEntriesOf and lookupFromSortedEntries', () => {
        const ts = (iso: string) => new Date(iso).getTime();
        const pts = [
            { timestamp: ts('2027-03-14T07:00:00Z'), localTime: '2027-03-14T03:00:00' },
            { timestamp: ts('2027-03-14T06:54:00Z'), localTime: '2027-03-14T01:54:00' },
            { timestamp: ts('2027-03-14T07:06:00Z'), localTime: 'bad' }, // skipped
        ];

        it('parses usable points into entries sorted by time', () => {
            expect(offsetEntriesOf(pts)).toEqual([
                { t: ts('2027-03-14T06:54:00Z'), off: -18000 },
                { t: ts('2027-03-14T07:00:00Z'), off: -14400 },
            ]);
            expect(offsetEntriesOf([])).toEqual([]);
        });

        it('looks up sorted entries exactly as buildOffsetLookup does', () => {
            const fromEntries = lookupFromSortedEntries(offsetEntriesOf(pts), -99);
            const built = buildOffsetLookup(pts, -99);
            for (const iso of [
                '2027-03-14T00:00:00Z',
                '2027-03-14T06:54:00Z',
                '2027-03-14T06:57:00Z',
                '2027-03-14T06:58:00Z',
                '2027-03-15T00:00:00Z',
            ]) {
                expect(fromEntries(ts(iso))).toBe(built(ts(iso)));
            }
            expect(lookupFromSortedEntries([], -18000)(0)).toBe(-18000);
        });
    });

    describe('formatStationTime browser-zone independence', () => {
        it('formatStationTime is independent of the browser timezone', () => {
            const sourcePath = path.resolve(__dirname, '../dateTime.tsx');
            const run = (zone: string) => {
                const script = `
                    const ts = require('typescript');
                    const src = require('fs').readFileSync(process.argv[1], 'utf8');
                    const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } });
                    const m = { exports: {} };
                    new Function('module', 'exports', out.outputText)(m, m.exports);
                    console.log(JSON.stringify({
                        tzOffset: new Date('2027-03-14T09:30:00Z').getTimezoneOffset(),
                        time: m.exports.formatStationTime(Date.parse('2027-03-14T09:30:00Z'), -14400),
                        dateTime: m.exports.formatStationDateTime(Date.parse('2027-03-14T09:30:00Z'), -14400),
                    }));
                `;
                const stdout = execFileSync(process.execPath, ['-e', script, sourcePath], {
                    env: { ...process.env, TZ: zone },
                    cwd: path.resolve(__dirname, '../../..'),
                    encoding: 'utf8'
                });
                return JSON.parse(stdout) as { tzOffset: number; time: string; dateTime: string };
            };
            const la = run('America/Los_Angeles');
            const utc = run('UTC');
            expect(la.tzOffset).toBe(480); // still PST at 09:30Z; the change is at 10:00Z
            expect(utc.tzOffset).toBe(0);
            expect(la.time).toBe('05:30 AM');
            expect(utc.time).toBe('05:30 AM');
            expect(la.dateTime).toBe(utc.dateTime);
        });
    });

    describe('formatDisplayTime', () => {
        it('formats ISO time string', () => {
            const result = formatDisplayTime('2024-01-01T12:00:00');
            expect(result).toBe('12:00 PM');
        });
    });

    describe('formatDisplayDateTime', () => {
        it('formats ISO datetime string', () => {
            const result = formatDisplayDateTime('2024-01-01T12:00:00');
            expect(result).toBe('Mon, Jan 01, 12:00 PM');
        });
    });
});
