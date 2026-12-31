# FlowEbb web

The FlowEbb web app at https://app.flowebb.com/: a fully static Next.js site
that maps nearby NOAA tide stations and charts tides for the selected station.
It calls the GraphQL API at `https://api.flowebb.com/graphql` from the browser. It
can also send a station and screen choices to a FlowEbb tide gauge.

Rules for contributors and agents are in [`CLAUDE.md`](CLAUDE.md).

## Prerequisites

- Node.js >= 20.11 (CI uses Node 22) and npm

## Getting started

```bash
cd web
npm ci
echo 'NEXT_PUBLIC_API_URL=https://api.flowebb.com' > .env.local   # or http://localhost:8080 for a local backend
npm run dev
```

The app is then at http://localhost:3000. The client appends `/graphql` to
`NEXT_PUBLIC_API_URL`. `.env.local` is gitignored.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | dev server on port 3000 |
| `npm run build` | static export to `out/` (stamps `NEXT_PUBLIC_BUILD_TIME` and `NEXT_PUBLIC_VERSION`) |
| `npm run lint` / `npm run lint:fix` | ESLint |
| `npm test` / `npm run test:watch` | Jest + React Testing Library |
| `npm run test:coverage` | Jest with coverage (70% threshold, not enforced in CI) |

`npm run start` (`next start`) does not serve a static export. To preview a
build, serve `out/` with any static file server.

## Stack

Next.js 15 (`output: 'export'`), React 18, TypeScript, Apollo Client, MUI,
Leaflet, Highcharts. There is no server: no API routes, SSR, or server actions.

## Features

- Map of nearby stations; picking a location selects the nearest station.
- Search for a town or place. The text goes to Photon (`photon.komoot.io`), a free
  OpenStreetMap search.
- Current tide status and a draggable, zoomable tide chart with a "now" marker,
  a date picker, and a daily moon-phase row.
- All times shown in the station's local zone.
- Last location and station remembered in browser storage.
- Tide gauge setup: opening a gauge's private link (`/#d=...`, its QR code) links it
  to this browser and shows a panel that sends it a station and screens.

Each of these has a decision record in [`docs/decisions/`](../docs/decisions/README.md).

## GraphQL usage

Queries live in `src/context/`. The app reads, and with the last one writes:

- `stations(lat, lon, limit) { id name state region distance latitude longitude source capabilities timeZoneOffset }`
- `tides(stationId, startDateTime, endDateTime) { localTime waterLevel nearestStation tideType timeZoneOffsetSeconds predictions { localTime timestamp height } extremes { localTime type timestamp height } }`
- `deviceSettings(key) { version updatedAt screens intervalSeconds station { id name state } }`
- `setDeviceSettings(secret, settings)` with the same fields

The contract is [`backend/graph/schema.graphql`](../backend/graph/schema.graphql).
There is no codegen, so check new fields against the schema by hand.

## Project structure

```
src/
├── apollo/       # Apollo Client setup
├── app/          # App Router entry (layout, page, providers)
├── components/   # TideInfo, TideChart, Map, MoonRow, PlaceSearch, GaugePanel, ...
├── config/       # environment (NEXT_PUBLIC_API_URL)
├── context/      # TideContext, StationContext, deviceSettings: queries and state
├── hooks/        # useTideDays, useChartPan, useElementWidth, useGaugeLinks
├── types/        # TypeScript types
└── utils/        # chart math, dates, moon, storage, gauge links, place search
```

Tests sit in `__tests__/` next to the code they cover.

## Deploy

`.github/workflows/deploy-web.yml` runs `scripts/deploy-frontend.sh prod`
(build, S3 sync, CloudFront invalidation) on every push to `main` that touches
`web/**`. Bucket and distribution IDs come from GitHub secrets.
