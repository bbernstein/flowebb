import { defineConfig } from '@playwright/test';

const outDir = process.env.OUT_DIR || 'smoke-output';
const isCI = !!process.env.CI;

export default defineConfig({
  outputDir: `${outDir}/test-results`,
  forbidOnly: isCI,
  reporter: isCI
    ? [['list'], ['json', { outputFile: `${outDir}/results.json` }], ['html', { outputFolder: `${outDir}/html`, open: 'never' }]]
    : [['list'], ['json', { outputFile: `${outDir}/results.json` }]],
  projects: [
    {
      // Offline unit tests for the helpers. Safe for PR CI: no network.
      name: 'unit',
      testDir: 'tests/unit',
    },
    {
      // The live smoke test against production. Run after deploys and daily.
      name: 'smoke',
      testDir: 'tests/smoke',
      timeout: 120_000,
      // One retry absorbs a cold Lambda or a CloudFront edge still warming up.
      // A test that only passes on retry is reported as "flaky", not hidden.
      retries: 1,
      use: {
        browserName: 'chromium',
        screenshot: 'on',
        trace: 'retain-on-failure',
      },
    },
  ],
});
