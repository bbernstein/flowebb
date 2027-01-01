import { expect, test } from '@playwright/test';
import {
  deviceSettingsUnusedKeyProblems,
  envelopeProblems,
  firmwareTidesProblems,
  formatQueryTime,
  isIgnorableRequestFailure,
  stationsProblems,
  webTidesProblems,
  windowContainsNow,
} from '../../src/checks.ts';
import { parseStationId } from '../../src/config.ts';
import { isUnreadableBody } from '../../src/instrument.ts';

const extreme = { type: 'HIGH', timestamp: 1, height: 2.5, localTime: '2026-12-11T10:00:00' };
const tide = {
  localTime: '2026-12-11T09:00:00',
  waterLevel: 1.2,
  tideType: 'RISING',
  timeZoneOffsetSeconds: -18000,
  nearestStation: '8447525',
  predictions: [{ localTime: '2026-12-11T09:00:00', timestamp: 1, height: 1.2 }],
  extremes: [extreme],
};

test('envelopeProblems reports GraphQL errors and missing data', () => {
  expect(envelopeProblems({ data: { tides: {} } }, 'tides')).toEqual([]);
  expect(envelopeProblems({ errors: [{ message: 'boom' }], data: null }, 'tides')).toHaveLength(2);
  expect(envelopeProblems({ data: {} }, 'tides')).toEqual(['data.tides is missing']);
});

test('firmwareTidesProblems accepts a good response', () => {
  expect(firmwareTidesProblems({ data: { tides: tide } })).toEqual([]);
});

test('firmwareTidesProblems rejects a bad tideType, empty extremes and bad numbers', () => {
  expect(firmwareTidesProblems({ data: { tides: { ...tide, tideType: 'SLACK' } } })).toEqual([
    'tideType is SLACK, want RISING or FALLING',
  ]);
  expect(firmwareTidesProblems({ data: { tides: { ...tide, extremes: [] } } })).toEqual(['extremes is empty']);
  expect(firmwareTidesProblems({ data: { tides: { ...tide, waterLevel: null, timeZoneOffsetSeconds: 1.5 } } })).toEqual([
    'waterLevel is not a number',
    'timeZoneOffsetSeconds is not an integer',
  ]);
  expect(firmwareTidesProblems({ data: { tides: { ...tide, extremes: [{ ...extreme, type: 'MID', height: 'x' }] } } })).toEqual([
    'extremes[0].type is MID',
    'extremes[0].height is not a number',
  ]);
});

test('firmwareTidesProblems stops at the envelope when data is missing', () => {
  expect(firmwareTidesProblems({ errors: [{ message: 'x' }] })).toHaveLength(2);
});

test('webTidesProblems checks predictions, station and extreme localTime', () => {
  expect(webTidesProblems({ data: { tides: tide } })).toEqual([]);
  expect(webTidesProblems({ data: { tides: { ...tide, predictions: [], nearestStation: '' } } })).toEqual([
    'nearestStation is missing',
    'predictions is empty',
  ]);
  expect(webTidesProblems({ data: { tides: { ...tide, predictions: [{ timestamp: 1 }] } } })).toEqual(['predictions[0] is malformed']);
  expect(webTidesProblems({ data: { tides: { ...tide, extremes: [{ ...extreme, localTime: '' }] } } })).toEqual([
    'extremes[0].localTime is missing',
  ]);
  expect(webTidesProblems({ data: null })).toEqual(['data.tides is missing']);
});

test('stationsProblems requires a non-empty list with ids and coordinates', () => {
  const s = { id: '1', name: 'A', latitude: 1, longitude: 2 };
  expect(stationsProblems({ data: { stations: [s] } })).toEqual([]);
  expect(stationsProblems({ data: { stations: [] } })).toEqual(['stations is empty']);
  expect(stationsProblems({ data: { stations: [{ ...s, id: '' }, { ...s, latitude: null }] } })).toEqual([
    'stations[0] has no id or name',
    'stations[1] has no coordinates',
  ]);
  expect(stationsProblems({})).toEqual(['data.stations is missing']);
});

test('deviceSettingsUnusedKeyProblems wants an explicit null and no errors', () => {
  expect(deviceSettingsUnusedKeyProblems({ data: { deviceSettings: null } })).toEqual([]);
  expect(deviceSettingsUnusedKeyProblems({ data: {} })).toEqual(['data.deviceSettings is missing']);
  expect(deviceSettingsUnusedKeyProblems({ data: null })).toEqual(['data.deviceSettings is missing']);
  expect(deviceSettingsUnusedKeyProblems({})).toEqual(['data.deviceSettings is missing']);
  expect(deviceSettingsUnusedKeyProblems({ data: { deviceSettings: { version: 'x' } } })).toEqual([
    'data.deviceSettings is not null for an unused key',
  ]);
});

// A storage failure answers with null AND an error; it must not pass as "nothing stored".
test('deviceSettingsUnusedKeyProblems reports an error beside the null', () => {
  const body = { errors: [{ message: 'device settings are unavailable' }], data: { deviceSettings: null } };
  expect(deviceSettingsUnusedKeyProblems(body)).toEqual(['GraphQL errors: [{"message":"device settings are unavailable"}]']);
});

test('isIgnorableRequestFailure ignores only aborted OpenStreetMap tiles', () => {
  expect(isIgnorableRequestFailure('https://a.tile.openstreetmap.org/1/2/3.png', 'net::ERR_ABORTED')).toBe(true);
  expect(isIgnorableRequestFailure('https://a.tile.openstreetmap.org/1/2/3.png', 'net::ERR_FAILED')).toBe(false);
  expect(isIgnorableRequestFailure('https://api.flowebb.com/graphql', 'net::ERR_ABORTED')).toBe(false);
  expect(isIgnorableRequestFailure('https://tile.openstreetmap.org.evil.com/x', 'net::ERR_ABORTED')).toBe(false);
  expect(isIgnorableRequestFailure('not a url', 'net::ERR_ABORTED')).toBe(false);
});

test('formatQueryTime drops milliseconds and the zone', () => {
  expect(formatQueryTime(new Date('2026-12-11T09:08:07.654Z'))).toBe('2026-12-11T09:08:07');
});

test('parseStationId reads TIDE_STATION_ID from the firmware config', () => {
  expect(parseStationId('const char* const TIDE_STATION_ID = "8447525";')).toBe('8447525');
  expect(() => parseStationId('nothing here')).toThrow('TIDE_STATION_ID not found');
});

test('isUnreadableBody matches only the navigated-away protocol error', () => {
  expect(isUnreadableBody(undefined)).toBe(false);
  expect(isUnreadableBody('SyntaxError: Unexpected token < in JSON')).toBe(false);
  expect(
    isUnreadableBody('Error: response.json: Protocol error (Network.getResponseBody): No resource with given identifier found'),
  ).toBe(true);
});

test('windowContainsNow compares station-local strings and is true without a full window', () => {
  const t = { localTime: '2026-12-11T09:00:00' };
  expect(windowContainsNow(t, { startDateTime: '2026-12-11T00:00:00', endDateTime: '2026-12-12T00:00:00' })).toBe(true);
  expect(windowContainsNow(t, { startDateTime: '2026-12-11T09:00:00', endDateTime: '2026-12-11T09:00:00' })).toBe(true);
  expect(windowContainsNow(t, { startDateTime: '2026-12-12T00:00:00', endDateTime: '2026-12-19T00:00:00' })).toBe(false);
  expect(windowContainsNow(t, { startDateTime: '2026-12-04T00:00:00', endDateTime: '2026-12-11T00:00:00' })).toBe(false);
  expect(windowContainsNow(t, undefined)).toBe(true);
  expect(windowContainsNow(t, { startDateTime: '2026-12-12T00:00:00' })).toBe(true);
  expect(windowContainsNow({}, { startDateTime: '2026-12-12T00:00:00', endDateTime: '2026-12-19T00:00:00' })).toBe(true);
});

// Issue #51: a chart chunk that does not contain now may have no tideType.
test('webTidesProblems requires tideType only when the request window contains now', () => {
  const noType = { data: { tides: { ...tide, tideType: null } } };
  const today = { startDateTime: '2026-12-11T00:00:00', endDateTime: '2026-12-12T00:00:00' };
  const nextWeek = { startDateTime: '2026-12-12T00:00:00', endDateTime: '2026-12-19T00:00:00' };
  const want = ['tideType is null, want RISING or FALLING'];
  expect(webTidesProblems(noType)).toEqual(want);
  expect(webTidesProblems(noType, today)).toEqual(want);
  expect(webTidesProblems(noType, nextWeek)).toEqual([]);
  expect(webTidesProblems({ data: { tides: { ...tide, tideType: 'SLACK' } } }, today)).toEqual([
    'tideType is SLACK, want RISING or FALLING',
  ]);
  expect(webTidesProblems({ data: { tides: { ...tide, tideType: null, waterLevel: null } } }, nextWeek)).toEqual([
    'waterLevel is not a number',
  ]);
});
