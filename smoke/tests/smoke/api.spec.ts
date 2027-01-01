import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { API_URL, APP_ORIGIN, DESKTOP_LOCATION, firmwareStationId } from '../../src/config.ts';
import {
  deviceSettingsUnusedKeyProblems,
  firmwareTidesProblems,
  formatQueryTime,
  stationsProblems,
  webTidesProblems,
  type GraphQLResponse,
} from '../../src/checks.ts';
import {
  FIRMWARE_TIDES_QUERY,
  GAUGE_DEVICE_SETTINGS_QUERY,
  WEB_DEVICE_SETTINGS_QUERY,
  WEB_STATIONS_QUERY,
  WEB_TIDES_QUERY,
} from '../../src/queries.ts';

const HOUR = 3600_000;

test.describe('API', () => {
  test('firmware tides query for the device station', async ({ request }) => {
    const now = Date.now();
    const res = await request.post(API_URL, {
      data: {
        operationName: 'GetTides',
        query: FIRMWARE_TIDES_QUERY,
        // The same window the firmware asks for: 24 hours back, 5 days ahead.
        variables: {
          stationId: firmwareStationId(),
          startDateTime: formatQueryTime(new Date(now - 24 * HOUR)),
          endDateTime: formatQueryTime(new Date(now + 120 * HOUR)),
        },
      },
    });
    expect(res.status()).toBe(200);
    expect(firmwareTidesProblems((await res.json()) as GraphQLResponse)).toEqual([]);
  });

  test('web GetStations and GetTides queries', async ({ request }) => {
    const st = await request.post(API_URL, {
      headers: { Origin: APP_ORIGIN },
      data: {
        operationName: 'GetStations',
        query: WEB_STATIONS_QUERY,
        variables: { lat: DESKTOP_LOCATION.latitude, lon: DESKTOP_LOCATION.longitude },
      },
    });
    expect(st.status()).toBe(200);
    const stations = (await st.json()) as GraphQLResponse;
    expect(stationsProblems(stations)).toEqual([]);

    const first = (stations.data!.stations as { id: string }[])[0];
    const now = Date.now();
    const td = await request.post(API_URL, {
      headers: { Origin: APP_ORIGIN },
      data: {
        operationName: 'GetTides',
        query: WEB_TIDES_QUERY,
        variables: {
          stationId: first.id,
          startDateTime: formatQueryTime(new Date(now - 12 * HOUR)),
          endDateTime: formatQueryTime(new Date(now + 36 * HOUR)),
        },
      },
    });
    expect(td.status()).toBe(200);
    expect(webTidesProblems((await td.json()) as GraphQLResponse)).toEqual([]);
  });

  // Reads only: saving would leave an item in the production table.
  for (const [client, query] of [
    ['gauge', GAUGE_DEVICE_SETTINGS_QUERY],
    ['web', WEB_DEVICE_SETTINGS_QUERY],
  ]) {
    test(`${client} deviceSettings query for an unused key is null without errors`, async ({ request }) => {
      const res = await request.post(API_URL, {
        data: {
          operationName: 'GetDeviceSettings',
          query,
          // 32 random hex characters, the form of a real key, so no gauge has it.
          variables: { key: randomBytes(16).toString('hex') },
        },
      });
      expect(res.status()).toBe(200);
      expect(deviceSettingsUnusedKeyProblems((await res.json()) as GraphQLResponse)).toEqual([]);
    });
  }

  test('CORS preflight allows the web app origin', async ({ request }) => {
    const res = await request.fetch(API_URL, {
      method: 'OPTIONS',
      headers: {
        Origin: APP_ORIGIN,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type',
      },
    });
    expect(res.status()).toBeLessThan(300);
    expect(res.headers()['access-control-allow-origin']).toBe(APP_ORIGIN);
  });
});
