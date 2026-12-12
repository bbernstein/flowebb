# FlowEbb backend

Go GraphQL API for FlowEbb. It runs as one AWS Lambda (`flowebb-graphql-prod`,
arm64) behind API Gateway at `https://api.flowebb.com/graphql`, and serves NOAA
tide predictions and station data to the web app and the ESP32 device.

Rules for contributors and agents, exact lint/coverage commands, and the list of
fields each client reads are in [`CLAUDE.md`](CLAUDE.md).

## Prerequisites

- Go 1.25 (version from `go.mod`)
- Docker and the AWS SAM CLI, only for running the API locally (tests need neither)

## Getting started

```bash
cd backend
go mod download
rm -rf graph/generated graph/model && go tool gqlgen generate   # generated code is gitignored
go test -race ./...
```

`gqlgen` is pinned as a `tool` in `go.mod`. Do not `go install` it separately.
Tests do not call NOAA or AWS; they use injected mocks.

## Run locally

```bash
docker network create sam-network   # once
./scripts/gostart.sh                 # DynamoDB Local, then `sam local start-api` on port 8080
```

The local API is then at `http://localhost:8080/graphql`. `template.yaml`
(`Stage=local`) sets the local cache configuration (see
[0014](../docs/decisions/0014-local-vs-prod-config-from-sam-template.md)).

## GraphQL API

The contract is [`graph/schema.graphql`](graph/schema.graphql). It is the source
of truth for every client; changes must be backward compatible (see the root
[`CLAUDE.md`](../CLAUDE.md)).

Two queries:

- `stations(lat: Float, lon: Float, limit: Int): [Station!]!` — stations nearest a point.
- `tides(stationId: ID!, startDateTime: String!, endDateTime: String!): TideData!` —
  current level, `tideType` (`RISING`, `FALLING`, `HIGH`, or `LOW`),
  `predictions`, and high/low `extremes` for the range. `startDateTime` and
  `endDateTime` are station-local times in `YYYY-MM-DDTHH:MM:SS` form (no zone suffix).
  The current level and `tideType` are for now, not for the range: they are
  computed from every loaded day (the range's days plus the day after), so a
  range that does not contain now still gets them when now is within one day
  of its end. Otherwise `tideType` is null.

Example:

```bash
curl -s -X POST -H "Content-Type: application/json" \
  -d '{"query":"query($id: ID!, $s: String!, $e: String!) { tides(stationId: $id, startDateTime: $s, endDateTime: $e) { localTime waterLevel tideType extremes { type localTime height } } }","variables":{"id":"9414290","s":"2026-01-30T00:00:00","e":"2026-01-31T00:00:00"}}' \
  https://api.flowebb.com/graphql
```

Notes:

- Times are handled in the station's local zone; `localTime` strings carry it
  ([0015](../docs/decisions/0015-backend-times-in-station-local-zone.md),
  [0038](../docs/decisions/0038-backend-noaa-gmt-and-iana-station-zone.md)).
- `timestamp` fields are Unix milliseconds. Heights are feet; distances are kilometers.
- Only NOAA stations are served today. The `source` field and model allow
  `UKHO` and `CHS`, but no client for them exists.
- Caching: in-memory LRU, then DynamoDB per station-day for predictions, and one
  S3 object for the station list.

## Project structure

| Path | Contents |
|---|---|
| `cmd/graphql/` | Lambda entry point (the deployed binary) |
| `cmd/stations/`, `cmd/tides/` | standalone handlers (not deployed) |
| `graph/` | schema, resolvers, and gqlgen output (`generated/`, `model/`, gitignored) |
| `internal/tide/` | predictions and extremes |
| `internal/station/` | NOAA station client |
| `internal/cache/` | LRU, DynamoDB, and S3 caches |
| `internal/config/` | `CACHE_*` environment config |
| `internal/timezone/` | lat/lon to IANA zone |
| `internal/models/`, `internal/api/`, `internal/handler/`, `pkg/http/` | models, handlers, HTTP client |
| `scripts/` | local helpers |

## Deploy

`.github/workflows/deploy-backend.yml` builds `cmd/graphql` and updates the
Lambda on every push to `main` that touches `backend/**`. Do not deploy from
your machine.
