import { expect, test } from '@playwright/test';
import { APEX_URL, APP_URL, API_URL, WWW_URL } from '../../src/config.ts';
import { instrument } from '../../src/instrument.ts';

test.describe('Landing page', () => {
  test('apex redirects to www, which loads and links to the app', async ({ page }) => {
    const log = instrument(page, API_URL);
    const resp = await page.goto(APEX_URL, { waitUntil: 'load' });
    expect(page.url()).toBe(WWW_URL);
    expect(resp?.status()).toBe(200);

    const appHost = new URL(APP_URL).host;
    expect(await page.locator(`a[href*="${appHost}"]`).count()).toBeGreaterThan(0);

    expect.soft(log.consoleErrors, 'console errors').toEqual([]);
    expect.soft(log.failedRequests, 'failed requests').toEqual([]);
    expect.soft(log.badStatus, '4xx/5xx responses').toEqual([]);
  });
});
