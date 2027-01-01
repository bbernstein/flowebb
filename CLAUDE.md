# FlowEbb

FlowEbb is a tide-tracking platform. A Go GraphQL API on AWS Lambda serves NOAA
tide predictions and stations at `https://api.flowebb.com/graphql`. A Next.js
static site (`app.flowebb.com`) and ESP32 devices (an LED device and a
round-LCD tide gauge) consume it. A static landing page (`www.flowebb.com`)
links to the app and makes no API calls. Terraform manages all AWS resources.
See `docs/architecture.md` for components and data flow.

## Never commit secrets or private data

This repo is public. Everything committed is visible to everyone, forever.

Never commit:
- tokens, passwords, API keys, private keys (`*.pem`, `id_rsa*`)
- AWS credentials, or AWS account details beyond what is already public
- Wi-Fi credentials (`firmware/src/config/wifi_credentials.h`)
- `.env*` files (except `*.example`)
- `terraform.tfvars`, Terraform state (`*.tfstate*`), `.terraform/`
- raw claude.ai export content or chat transcripts (`conversations*.json`)
- customer or user data, and personal info: names, emails, phone numbers, addresses

Never print secret values to the terminal, logs, files, or chat.

For config, commit a template (`*.example`, `*.template`) with placeholder
values, and keep the real file gitignored. If a value you need is sensitive,
stop and ask the owner. Do not guess, invent, or inline it.

`bash scripts/check-repo-rules.sh` (also run in CI) fails if a known sensitive
file is tracked. `gitleaks` runs in CI on every PR. Neither replaces judgment.

## Routing: which platform does a request touch?

| Request area | Directory | Stack | Rules |
|---|---|---|---|
| UI, pages, charts, maps, styling | `web/` | Next.js 15, React 18, Apollo, MUI, Leaflet, Highcharts | `web/CLAUDE.md` |
| Marketing landing page, SEO, `www.flowebb.com` | `www/` | Static HTML/CSS, html-validate, S3 + CloudFront | `www/CLAUDE.md` |
| API, GraphQL schema, tide/station data, tide gauge settings, NOAA client, caching, Lambda code | `backend/` | Go 1.25, gqlgen, AWS Lambda (arm64), DynamoDB, S3 | `backend/CLAUDE.md` |
| AWS resources, DNS, CloudFront, IAM, Lambda config, CI deploy roles | `infra/` | Terraform 1.5 | `infra/CLAUDE.md` |
| ESP32 devices (LED device, round-LCD tide gauge), Wi-Fi, on-device tide logic | `firmware/` | ESP32-S3, PlatformIO/Arduino, NeoPixel, LovyanGFX | `firmware/CLAUDE.md` |
| Post-deploy smoke test against production | `smoke/` | Playwright (`@playwright/test`), TypeScript | `smoke/README.md` |
| CI workflows, repo rules, docs | `.github/`, `scripts/`, `docs/` | GitHub Actions, bash | this file |
| Future: iPhone, Apple Watch | `apps/ios/`, `apps/watchos/` (not created yet) | Swift | see `docs/adding-a-platform.md` |

A request that needs new or changed data in a client (web, firmware, apps)
is also a `backend/` change. Read the target platform's `CLAUDE.md` before
editing it.

## The API contract

`backend/graph/schema.graphql` is the source of truth for every client.
Changing it is a cross-platform change.

Make backward-compatible changes only: add fields, types, and optional
arguments. Do not remove, rename, or change the type or nullability of
an existing field or argument. Devices in the field and the deployed web
site cannot update in lockstep with the backend. To retire a field, mark it
`@deprecated`, migrate every client, and remove it in a later PR only
after the owner confirms that no deployed client still reads it.

No client uses schema-based codegen, so CI cannot catch a contract break.
Before changing a field, search for it in `web/src/` and `firmware/src/`.

## Cross-platform change protocol

1. Identify every affected platform from the routing table. (`www/` makes no
   API calls, so it is only affected when the landing page's claims change.)
2. Change the contract first: edit `backend/graph/schema.graphql` and keep
   it backward compatible.
3. Dispatch one agent per affected platform **in parallel** using the
   definitions in `.claude/agents/` (`backend`, `web`, `www`, `infra`, `firmware`).
   Give each one the agreed schema change and the exact task for its
   platform. Each works only inside its own directory.
4. Collect their reports. Check that each ran its platform's lint and tests.
5. Ship one branch and one PR for the whole feature.
6. Deploy order: infra → backend → web/www/apps. Firmware goes last, and the
   backend must never require a firmware update to work.

## Git rules

- Never commit to `main`. Work on a branch and open a PR.
- PRs are squash-merged. (The one-time history import was the only
  merge-commit exception.)
- Before committing, run lint and tests for every platform you changed.
- Every code change needs unit tests that cover it.
- Keep the docs in step with the code, in the same PR. After a change, check
  every doc that describes what you touched, and fix any statement the change
  made false: the platform's `README.md` and `CLAUDE.md` (directory map,
  commands, versions, API fields it reads), the root `README.md`,
  `docs/architecture.md`, and this file's routing and commands tables. Add or
  amend a decision record when behavior changes. Do not rewrite past decision
  records, plans, or specs; supersede or amend them instead. If you find drift
  you are not fixing, say so in your report or open an issue.
- If a change makes an existing test fail, ask the owner before changing
  the test.
- Write a descriptive commit message stating what changed and why.
- Every push to a PR gets two automated reviews. Copilot (Balanced effort) is
  auto-requested by the `copilot-review` ruleset. Claude runs
  `.github/workflows/claude-code-review.yml`, and its `claude-review` job is a
  required check next to `ci-gate`. Address or reply to every finding from
  both before asking the owner to merge.

## Commands quick reference

Run each from its platform directory. Full details are in each platform's
`CLAUDE.md`.

| Platform | Install / generate | Lint | Test | Build / run |
|---|---|---|---|---|
| `backend/` | `rm -rf graph/generated graph/model && go tool gqlgen generate` (gqlgen is a `tool` in go.mod) | `go run github.com/golangci/golangci-lint/cmd/golangci-lint@v1.64.8 run --timeout=5m` | `go test -race ./...` (≥90% coverage enforced in CI) | `go build ./...` |
| `web/` | `npm ci` | `npm run lint` | `npm test` | `npm run dev` (port 3000), `npm run build` |
| `www/` | `npm ci` | `npm run lint` | `npm test` | none (static files in `www/site/`) |
| `infra/terraform/` | `tflint --init` | `terraform fmt -check -recursive`, `tflint --recursive` | `terraform plan` from `environments/prod/` (read-only) | apply only via `deploy-infra.yml` |
| `firmware/` | `cp src/config/wifi_credentials.h.template src/config/wifi_credentials.h` | none yet | `pio test -e native` (host tests), `node --test test/web/search.test.mjs` | `pio run` (LED device), `pio run -e gauge` (tide gauge), `pio run -t upload`, `pio device monitor` |
| `smoke/` | `npm ci`, `npx playwright install chromium` | `npm run lint` | `npm test` (offline unit tests) | `npm run smoke` (hits production) |
| repo root | | | `bash scripts/check-repo-rules.test.sh` | `bash scripts/check-repo-rules.sh` |

CI is `.github/workflows/verify.yml`. It runs path-filtered jobs per
platform, and `ci-gate` is the required check. Deploy workflows
(`deploy-backend.yml`, `deploy-web.yml`, `deploy-www.yml`, `deploy-infra.yml`) run automatically
on push to `main`, each filtered to its own platform directory (and its own
workflow file), and can also be dispatched manually from `main`. Merging a PR
therefore deploys the platforms it touched. Never dispatch one without the
owner's go-ahead.

Each deploy workflow ends with a `smoke` job that calls `smoke.yml`, a
Playwright smoke test against the live sites. `smoke.yml` also runs daily and
can be dispatched by hand (it only reads public URLs). On failure it opens a
`smoke-test-failure` issue (or comments on the open one) and posts to Slack
when the `SLACK_WEBHOOK_URL` secret is set. Treat an open `smoke-test-failure`
issue as production being broken: fix it before other work. See decision 0047.

Infra PRs: a PR that intentionally changes infrastructure makes `infra-plan`
fail (the plan has changes), so `ci-gate` fails. That is by design. The owner
reviews the plan summary and merges with admin bypass, and the push to `main`
runs `deploy-infra`. Do not loop trying to make that check pass. Stop and
ask the owner. Details are in `infra/CLAUDE.md`.

## Decisions

Check `docs/decisions/` before changing behavior in an area. Add a record
there when you make a non-obvious choice.

Key decisions:

- [0033: Return to a single monorepo now that Claude Code reads files on demand](docs/decisions/0033-monorepo-reunified-2026.md)
- [0001: Static site on S3 and CloudFront, API on API Gateway and Lambda](docs/decisions/0001-static-site-and-api-on-separate-domains.md)
- [0025: Serve the API as one GraphQL Lambda built with gqlgen](docs/decisions/0025-graphql-api-with-gqlgen.md)
- [0026: The device is a thin GraphQL client and depends on fixed tide fields](docs/decisions/0026-device-graphql-contract.md)
- [0004: Infra and application deploys are separate; Terraform ignores Lambda code](docs/decisions/0004-infra-and-app-deploys-are-separate.md)
- [0035: The www landing page is its own static site and CloudFront distribution](docs/decisions/0035-www-landing-site.md)
- [0015: The backend handles all tide times in the station's local zone](docs/decisions/0015-backend-times-in-station-local-zone.md)
- [0038: Backend fetches NOAA in GMT and uses a lat/lon-derived IANA zone](docs/decisions/0038-backend-noaa-gmt-and-iana-station-zone.md)
- [0053: Device settings are stored by the API under a hash of a private link](docs/decisions/0053-device-settings-by-private-link.md)

## Adding a platform

Follow `docs/adding-a-platform.md`.
