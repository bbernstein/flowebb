# Smoke test

A browser smoke test against the live production sites. It checks that the API,
the web app and the landing page work together after a deploy. It only reads
public URLs: it needs no AWS credentials and no secrets.

## What it checks

- **API** (`tests/smoke/api.spec.ts`), with the exact query shapes the clients send
  (`src/queries.ts`):
  - the firmware's `tides` query for `TIDE_STATION_ID`, read from
    `firmware/src/config/config.h`
  - the web app's `GetStations` and `GetTides` queries
  - the gauge's and the web app's `deviceSettings` queries, with a new random key
    each time: the answer must be null without errors. This reads the
    `device-settings` table but never saves to it (decision 0053).
  - CORS: a preflight from `https://app.flowebb.com` gets
    `access-control-allow-origin` back
- **Web app, desktop, location allowed** (`tests/smoke/app.spec.ts`): stations
  and tides load, the chart renders, RISING or FALLING shows, map tiles and
  station markers appear, picking another marker loads that station's tides,
  and after a reload the remembered station is used (decision 0017).
- **Web app, phone (`iPhone 14`), location denied:** falls back to the default
  location and shows tides, with no horizontal overflow.
- **Landing page** (`tests/smoke/www.spec.ts`): `flowebb.com` redirects to
  `https://www.flowebb.com/`, which returns 200 and links to the app.
- **Throughout:** no console errors, no GraphQL `errors`, no failed requests,
  no 4xx/5xx responses.

It asserts shape and non-emptiness only, never particular stations or tide
values, because NOAA data changes.

The web app sends `GetTides` both for the station's current day (the info
panel) and for chart chunks of up to 7 days, which may not contain now. The
browser checks require `tideType` only on a response whose requested window
contains its `localTime` (now at the station). The info panel's RISING or
FALLING text is still checked on the page (issue #51).

Known noise it ignores: Leaflet cancels in-flight OpenStreetMap tile requests
when the map zooms (`net::ERR_ABORTED`), and Chromium drops the body of a
GraphQL response that was in flight during a page reload. Reading such a body
can also hang, so each body read gives up after 5 seconds and counts as
unreadable (issue #51). The fixed build-info
footer overlapping the chart in full-page phone screenshots is expected.

## Run it locally

```bash
cd smoke
npm ci
npx playwright install chromium
npm run smoke
```

Screenshots, traces and `results.json` go to `smoke-output/` (set `OUT_DIR` to
change it). To point it at other hosts, set `SMOKE_API_URL`, `SMOKE_APP_URL`,
`SMOKE_APEX_URL` or `SMOKE_WWW_URL`.

| Command | What |
|---|---|
| `npm run lint` | Type-check (`tsc --noEmit`) |
| `npm test` | Offline unit tests for the helpers and the failure reporter (`tests/unit/`). Safe anywhere; this is what PR CI runs. |
| `npm run smoke` | The live smoke test against production (`tests/smoke/`) |
| `npm run report-failure` | Files the failure issue and Slack message. Only CI runs this. |
| `npm run notify-test` | Sends a Slack test message to `SLACK_WEBHOOK_URL`. CI runs this for a manual run with `test_notification`. |

The `smoke` project retries a failed test once. A test that passes only on the
retry is reported as flaky.

## In CI

`.github/workflows/smoke.yml` runs it:

- after every deploy: `deploy-backend.yml`, `deploy-web.yml`, `deploy-www.yml`
  and `deploy-infra.yml` each call it as their last job, so a failure turns
  that deploy run red;
- daily at 13:17 UTC (`schedule`), to catch NOAA or third-party breakage
  between deploys;
- on demand (`workflow_dispatch`).

### Check the Slack setup

Run **Smoke Test** by hand (Actions → Smoke Test → Run workflow) with
**test_notification** checked. That run skips the smoke test and files no
issue. It only posts a test message to Slack through the same webhook a real
failure uses. The run fails if `SLACK_WEBHOOK_URL` is not set or Slack rejects
the message.

PR CI (`verify.yml`, job `smoke-check`) never hits production. It type-checks
and runs the unit tests when `smoke/**` or a workflow changes.

### When it fails

`scripts/report-failure.ts` (`src/report.ts`):

1. Opens an issue labelled `smoke-test-failure`, assigned to the repo owner,
   with the trigger, commit, run link and failed checks. If one is already open,
   it adds a comment there instead, so repeated failures gather in one issue.
2. Posts a message to Slack if the repository secret `SLACK_WEBHOOK_URL` (a
   Slack incoming webhook) is set. Without it, the Slack step is skipped with a
   notice.

The run uploads `smoke-output` (screenshots, traces, HTML report) as an
artifact. Close the issue once the fix has deployed and the smoke test passes
again. See [decision 0047](../docs/decisions/0047-post-deploy-smoke-test.md).
