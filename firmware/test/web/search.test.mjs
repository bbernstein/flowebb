import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchStations, stationLabel } from '../../src/gauge/web/search.mjs';

const st = (id, name, state) => ({ id, name, state });
const list = [
  st('8447605', 'HYANNISPORT', 'MA'),
  st('8725110', 'HYANNIS', 'FL'),
  st('TEC4771', 'Roseau', ''),
];

test('every word must match', () => {
  const { matches, total } = matchStations(list, 'hyannis ma');
  assert.deepEqual(matches.map((s) => s.id), ['8447605']);
  assert.equal(total, 1);
});

test('ignores case and extra spaces', () => {
  const { matches } = matchStations(list, '  HyAnNiS ');
  assert.deepEqual(matches.map((s) => s.id), ['8447605', '8725110']);
});

test('matches the ID', () => {
  assert.deepEqual(matchStations(list, '8447605').matches.map((s) => s.id), ['8447605']);
});

test('limits and counts', () => {
  const many = Array.from({ length: 50 }, (_, i) => st(String(1000 + i), 'Bay ' + i, 'ME'));
  const { matches, total } = matchStations(many, 'bay');
  assert.equal(matches.length, 30);
  assert.equal(total, 50);
});

test('empty query', () => {
  assert.deepEqual(matchStations(list, '   '), { matches: [], total: 0 });
});

test('a null state does not break matching', () => {
  assert.deepEqual(matchStations([st('TEC4771', 'Roseau', null)], 'roseau').total, 1);
});

test('label', () => {
  assert.equal(stationLabel(list[0]), 'HYANNISPORT, MA · 8447605');
  assert.equal(stationLabel(st('TEC4771', 'Roseau, Dominica', '')), 'Roseau, Dominica · TEC4771');
  assert.equal(stationLabel(st('TEC4771', 'Roseau, Dominica', null)), 'Roseau, Dominica · TEC4771');
});

test('odd characters are returned unchanged', () => {
  assert.equal(stationLabel(st('1', "O'Neil & <Bay>", null)), "O'Neil & <Bay> · 1");
});
