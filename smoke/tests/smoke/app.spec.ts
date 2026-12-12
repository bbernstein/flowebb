import { devices, expect, test, type Page } from '@playwright/test';
import { API_URL, APP_URL, DESKTOP_LOCATION } from '../../src/config.ts';
import { stationsProblems, webTidesProblems, type GraphQLResponse } from '../../src/checks.ts';
import { instrument, isUnreadableBody, type PageLog } from '../../src/instrument.ts';

const LOAD_TIMEOUT = 45_000;

function tidesCalls(log: PageLog) {
  return log.gql.filter((g) => g.op === 'GetTides');
}
function stationOf(body: GraphQLResponse | undefined): string | undefined {
  return (body?.data?.tides as { nearestStation?: string } | undefined)?.nearestStation;
}

async function waitForChart(page: Page) {
  await expect(page.locator('.highcharts-container').first()).toBeVisible({ timeout: LOAD_TIMEOUT });
}

/** Waits until at least `count` GetTides responses have arrived and been parsed. */
async function waitForTides(log: PageLog, count: number, timeout = LOAD_TIMEOUT) {
  await expect
    .poll(async () => {
      await log.settle();
      return tidesCalls(log).length;
    }, { timeout })
    .toBeGreaterThanOrEqual(count);
  await log.settle();
}

function expectCleanLog(log: PageLog) {
  const bad = log.gql.filter((g) => (g.parseError && !isUnreadableBody(g.parseError)) || g.body?.errors?.length || g.status !== 200);
  expect.soft(bad, 'GraphQL errors').toEqual([]);
  expect.soft(log.consoleErrors, 'console errors').toEqual([]);
  expect.soft(log.failedRequests, 'failed requests').toEqual([]);
  expect.soft(log.badStatus, '4xx/5xx responses').toEqual([]);
}

test.describe('Web app', () => {
  test('desktop with location allowed: load, pick a station, remember it', async ({ browser }, testInfo) => {
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 1100 },
      geolocation: DESKTOP_LOCATION,
      permissions: ['geolocation'],
    });
    const page = await ctx.newPage();
    const log = instrument(page, API_URL);

    await test.step('first load shows stations, tides, chart and map', async () => {
      const resp = await page.goto(APP_URL, { waitUntil: 'domcontentloaded', timeout: LOAD_TIMEOUT });
      expect(resp?.status()).toBe(200);
      await waitForChart(page);
      await waitForTides(log, 1);

      const st = log.gql.find((g) => g.op === 'GetStations');
      expect(st, 'GetStations was sent').toBeTruthy();
      expect(stationsProblems(st!.body ?? {})).toEqual([]);
      expect(webTidesProblems(tidesCalls(log)[0].body ?? {}, tidesCalls(log)[0].variables)).toEqual([]);

      await expect(page.locator('body')).toContainText(/rising|falling/i);
      await expect.poll(() => page.locator('.leaflet-tile-loaded').count(), { timeout: LOAD_TIMEOUT }).toBeGreaterThan(0);
      await expect.poll(() => page.locator('.leaflet-marker-icon').count(), { timeout: LOAD_TIMEOUT }).toBeGreaterThan(0);
      await testInfo.attach('desktop', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    });

    await test.step('picking another station marker loads its tides', async () => {
      const markers = await page.locator('.leaflet-marker-icon').count();
      if (markers < 2) {
        testInfo.annotations.push({ type: 'note', description: 'only one station marker; station switch not checked' });
        return;
      }
      const firstStation = stationOf(tidesCalls(log)[0].body);
      let switched = false;
      for (let i = 0; i < markers && !switched; i++) {
        const before = tidesCalls(log).length;
        await page.locator('.leaflet-marker-icon').nth(i).click({ force: true });
        try {
          await waitForTides(log, before + 1, 8_000);
        } catch {
          continue; // that marker was the current station
        }
        const last = tidesCalls(log).at(-1)!;
        switched = stationOf(last.body) !== firstStation;
        if (switched) expect(webTidesProblems(last.body ?? {}, last.variables)).toEqual([]);
      }
      expect(switched, 'some marker loads a different station').toBe(true);
      await testInfo.attach('desktop-station2', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    });

    await test.step('after a reload the remembered station is used (decision 0017)', async () => {
      const stored = await page.evaluate(() => ({
        loc: localStorage.getItem('lastLocation'),
        st: localStorage.getItem('lastStation'),
      }));
      expect(stored.loc, 'lastLocation saved').toBeTruthy();
      expect(stored.st, 'lastStation saved').toBeTruthy();
      const rememberedId = (JSON.parse(stored.st!) as { id: string }).id;

      // Let in-flight requests finish first, so a response cut off by the
      // reload is not mistaken for a broken one.
      await page.waitForLoadState('networkidle');
      await log.settle();
      const before = tidesCalls(log).length;
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForTides(log, before + 1);
      // Check the request, not the response: Chromium may drop the body of a
      // response that was in flight during the reload.
      expect(tidesCalls(log)[before].variables.stationId).toBe(rememberedId);
      await waitForChart(page);
      await expect(page.locator('body')).toContainText(/rising|falling/i);
    });

    expectCleanLog(log);
    await ctx.close();
  });

  test('phone with location denied falls back to the default location', async ({ browser }, testInfo) => {
    // No geolocation permission: the app falls back to DEFAULT_LOCATION.
    const ctx = await browser.newContext({ ...devices['iPhone 14'] });
    const page = await ctx.newPage();
    const log = instrument(page, API_URL);

    const resp = await page.goto(APP_URL, { waitUntil: 'domcontentloaded', timeout: LOAD_TIMEOUT });
    expect(resp?.status()).toBe(200);
    await waitForTides(log, 1);
    await waitForChart(page);
    expect(webTidesProblems(tidesCalls(log)[0].body ?? {}, tidesCalls(log)[0].variables)).toEqual([]);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, 'horizontal overflow in px').toBeLessThanOrEqual(1);
    // The fixed build-info footer overlaps the chart in full-page captures; that is expected.
    await testInfo.attach('mobile', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });

    expectCleanLog(log);
    await ctx.close();
  });
});
