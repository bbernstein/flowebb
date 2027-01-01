# FlowEbb

FlowEbb is a tide-tracking platform. A GraphQL API serves NOAA tide
predictions and station data. A web app charts and maps them, a static landing
page introduces the product, and two small ESP32 devices show the tide at home:
one with a single LED, and a tide gauge with a round screen that can be set up
from the web app.

- Landing page: `https://www.flowebb.com/` (the apex `flowebb.com` redirects here)
- Web app: `https://app.flowebb.com/`
- API: `https://api.flowebb.com/graphql` (contract: [`backend/graph/schema.graphql`](backend/graph/schema.graphql))
- Architecture: [`docs/architecture.md`](docs/architecture.md)
- Rules for contributors and AI agents: [`CLAUDE.md`](CLAUDE.md)

## Layout

| Directory | What | Stack |
|---|---|---|
| [`backend/`](backend/README.md) | GraphQL API on AWS Lambda | Go, gqlgen, DynamoDB, S3 |
| [`web/`](web/README.md) | Static web app on S3 + CloudFront (`app.flowebb.com`) | Next.js, React, Apollo, MUI, Leaflet, Highcharts |
| [`www/`](www/README.md) | Static landing page on its own S3 + CloudFront (`www.flowebb.com`) | Hand-written HTML/CSS, html-validate |
| [`infra/`](infra/README.md) | All AWS resources | Terraform |
| [`firmware/`](firmware/README.md) | Tide LED device and round-LCD tide gauge | ESP32-S3, PlatformIO, NeoPixel, LovyanGFX |
| [`smoke/`](smoke/README.md) | Smoke test of the live sites, run after every deploy and daily | Playwright, TypeScript |
| `docs/` | Architecture, decisions, how to add a platform | |
| `scripts/` | Repo rules check (`check-repo-rules.sh`) and its test | bash |
| `.claude/agents/` | One Claude Code agent per platform | |
| `.github/workflows/` | CI (`verify.yml`), Claude PR review, deploys (on push to `main`, or manual dispatch), and the production smoke test (`smoke.yml`) | GitHub Actions |

iOS and watchOS apps will live under `apps/` (see [`docs/adding-a-platform.md`](docs/adding-a-platform.md)).

## Quick start

```bash
git clone https://github.com/bbernstein/flowebb
cd flowebb
```

Then follow the README of the platform you are working on:

- **Backend:** `cd backend`, run `go tool gqlgen generate`, then `go test -race ./...`. See [`backend/README.md`](backend/README.md) and [`backend/CLAUDE.md`](backend/CLAUDE.md).
- **Web:** `cd web && npm ci && npm run dev`. See [`web/README.md`](web/README.md).
- **WWW:** `cd www && npm ci && npm run lint && npm test`. Open `www/site/index.html` in a browser to view it. See [`www/README.md`](www/README.md).
- **Infra:** `cd infra/terraform/environments/prod && terraform init && terraform plan` (read-only; apply runs only in CI). See [`infra/README.md`](infra/README.md).
- **Firmware:** `cd firmware`, create `wifi_credentials.h` from the template, then `pio test -e native` and `pio run -t upload`. See [`firmware/README.md`](firmware/README.md).

Merging a PR to `main` deploys every platform it touched (except firmware,
which is flashed by hand), then smoke-tests production. See
[`docs/architecture.md`](docs/architecture.md) and [`smoke/README.md`](smoke/README.md).

Open `flowebb.code-workspace` in VS Code for one folder per platform.

## History

The `backend/`, `web/`, `infra/`, and `firmware/` directories were imported
from the original `flowebb-go`, `flowebb-web`, `flowebb-infra`, and
`flowebb-esp` repos with full history, so `git log` and `git blame` work on
every file. `www/` was created in this repo. See
[0033](docs/decisions/0033-monorepo-reunified-2026.md).

