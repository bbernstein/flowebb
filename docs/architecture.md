# Architecture

## Components

| Component | Directory | Runs on |
|---|---|---|
| GraphQL API | `backend/` | AWS Lambda (Go, arm64) behind API Gateway at `https://api.flowebb.com/graphql` |
| Web app | `web/` | Static Next.js export in S3, served by CloudFront at `app.flowebb.com` |
| Landing page | `www/` | Static HTML in S3, own CloudFront distribution, `www.flowebb.com` (apex redirects) |
| Tide LED device | `firmware/` | ESP32-S3 with one NeoPixel LED |
| Tide gauge | `firmware/src/gauge/` | ESP32-S3-LCD-1.28 with a round LCD, a second build in `firmware/` (`env:gauge`) |
| Infrastructure | `infra/` | Terraform, with remote state in S3 (`flowebb-terraform-state-bucket`) and lock table `terraform-state-lock` |
| CI/CD | `.github/workflows/` | GitHub Actions (`verify.yml` and `claude-code-review.yml` on PRs; `deploy-*.yml` on push to `main` or manual dispatch; `smoke.yml` after each deploy, daily, or by hand) |
| Smoke test | `smoke/` | Playwright in GitHub Actions, against the live `api`, `app` and `www` sites |
| Future clients | `apps/ios/`, `apps/watchos/` | not created yet (see `adding-a-platform.md`) |

## Data flow

```
NOAA Tides & Currents API
        │  (station list, tide predictions)
        ▼
Go Lambda (backend/)  ── GraphQL at api.flowebb.com/graphql
  ├─ in-memory LRU cache
  ├─ DynamoDB: tide prediction cache (TTL)
  ├─ DynamoDB: device-settings table, settings sent to tide gauges (TTL)
  └─ S3: station list cache
        │
        ├──────────────► Web app (web/): static site on S3 + CloudFront at
        │                 app.flowebb.com; browser calls the API with Apollo Client,
        │                 and Photon (photon.komoot.io) to search for a place
        │
        ├──────────────► Landing page (www/): static HTML on its own S3 +
        │                 CloudFront at www.flowebb.com; no API calls, it only
        │                 links to the web app
        │
        └──────────────► ESP32 device (firmware/): wakes, polls the same
                          endpoint over Wi-Fi, sets LED color, deep-sleeps
        │
        └──────────────► Tide gauge (firmware/src/gauge/): downloads tides week
                          by week, stores 13 months in its flash, and shows the
                          chart and moon on a round LCD, with or without Wi-Fi;
                          also serves a settings page (station, screens) to a
                          phone on the same Wi-Fi, and passes the station list
                          through from the API (ADR 0049, 0052); checks the API
                          about hourly for settings sent from the web app
                          (ADR 0053)
```

The API exposes three queries, `stations(lat, lon, limit)`,
`tides(stationId, startDateTime, endDateTime)` and `deviceSettings(key)`, and one
mutation, `setDeviceSettings(secret, settings)`. Tide responses include water
level, tide type (rising/falling), predictions, and high/low extremes.

API Gateway throttles each route to 100 requests per second, with bursts of
200. These are targets rather than hard caps.

The `device-settings` table (key `deviceKey`, expiry attribute `ttl`) holds the
settings chosen for a tide gauge on the website, for a year after the last save.
The Lambda gets its name in `DEVICE_SETTINGS_TABLE`.

## Setting up a tide gauge from the website

```
Gauge: makes a random secret, shows it as a QR code
  │      https://app.flowebb.com/#d=<secret>
  ▼
Browser: keeps the secret; sends it with a station and screens
  │      setDeviceSettings(secret, settings)
  ▼
API: stores the settings under key = hash of the secret
  ▲
  │      deviceSettings(key), about once an hour
Gauge: applies settings whose version it has not seen
```

Whoever has the link can change the gauge. The key can only read the settings.
Neither may be logged. The gauge keeps its last settings when the API can't be
reached. See [0053](decisions/0053-device-settings-by-private-link.md).

## The API contract

`backend/graph/schema.graphql` is the single contract for every client. No
client generates code from it, so contract breaks are not caught by CI.
Changes must be backward compatible because deployed web builds and devices
in the field update on their own schedules. See the root `CLAUDE.md`.

## Infrastructure and deploys

- Terraform in `infra/` owns every AWS resource: Lambda, API Gateway, DynamoDB,
  S3 buckets, CloudFront (one distribution for the web app, one for the landing
  page in module `www_site`), Route53, ACM, IAM, and the GitHub OIDC provider.
- CI authenticates to AWS through GitHub OIDC by assuming the role
  `flowebb-github-actions-prod`. No long-lived AWS keys are stored in GitHub.
  The repos allowed to assume it are listed in the `github_repos` variable and
  `github_oidc_extra_subjects` in `infra/terraform/environments/prod/main.tf`
  (`bbernstein/flowebb` uses the ID-based subject in the latter; never remove it).
- Each deploy workflow runs on push to `main`, filtered to its own platform
  directory and workflow file, and can also be dispatched manually from `main`
  (`workflow_dispatch`):
  - `deploy-infra.yml` runs `terraform apply`.
  - `deploy-backend.yml` builds `cmd/graphql` and updates Lambda `flowebb-graphql-prod`.
  - `deploy-web.yml` runs `web/scripts/deploy-frontend.sh prod` (S3 sync + CloudFront invalidation).
  - `deploy-www.yml` runs `www/scripts/deploy.sh` (S3 sync + CloudFront invalidation for the landing page).
- Each deploy workflow then runs a final `smoke` job, which calls the reusable
  `smoke.yml`: a Playwright smoke test of the live API, web app and landing
  page (`smoke/`). A failure turns that deploy run red, opens a
  `smoke-test-failure` issue (or comments on the open one), and posts to Slack
  when the `SLACK_WEBHOOK_URL` secret is set. `smoke.yml` also runs daily at
  13:17 UTC and on manual dispatch. A manual run with `test_notification`
  checked skips the test and only sends a Slack test message. A failure does not roll back the deploy
  (decision 0047).
- `verify.yml` runs path-filtered lint and test jobs per platform (plus
  `smoke-check`, which type-checks and unit-tests `smoke/` without touching
  production) and gates
  them with the required `ci-gate` job. `claude-code-review.yml` posts a
  Claude review on every PR push; its `claude-review` job is also required.
- Deploy order for a cross-platform change: infra → backend → web/www/apps → firmware.
  Firmware is never deployed by CI; devices are flashed by hand.
