# Gauge Setup From The Website Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Scan a code on the tide gauge, pick its station on the app.flowebb.com map, and have the gauge pick the change up by itself.

**Architecture:** The gauge makes a random secret and shows it as a link. The website keeps the secret in the browser and saves settings through a GraphQL mutation; the API stores them in DynamoDB under a hash of the secret (the key). The gauge asks for its settings by key, in its existing background task, and applies them through the same path as its own settings page.

**Tech Stack:** Terraform 1.5 (AWS provider 5), Go 1.25 with gqlgen 0.17.64 and AWS SDK v2, Next.js 15 / React 18 / Apollo / MUI, ESP32-S3 Arduino core 2.0.17 with ArduinoJson 7 and LovyanGFX.

**Spec:** `docs/superpowers/specs/2026-12-30-gauge-setup-from-website-design.md`

## Global Constraints

- Three PRs, in order, each merged and deployed before the next is merged: **PR 1** Task 1 (branch `infra/device-settings-ci-role`), **PR 2** Task 2 (branch `infra/device-settings-table`), **PR 3** Tasks 3 to 10 (branch `feature/gauge-website-setup`). Never commit to `main`, never merge, never run `terraform apply`.
- `infra-plan` and `ci-gate` fail on PR 1 and PR 2 by design. Stop and ask the owner to review and merge.
- Schema changes are additions only.
- Never log, print, commit or put in a URL query a real secret or key. Clients send both as GraphQL variables. The dummy secret for screenshots is 22 `A`s.
- Secret: 22 characters, unpadded base64url of 16 random bytes, so it matches `^[A-Za-z0-9_-]{21}[AQgw]$`. Key: first 32 lowercase hex characters of SHA-256 over those 22 ASCII characters.
- **Shared example, tested in Go, TypeScript and C++:** secret `AAECAwQFBgcICQoLDA0ODw` (bytes 0 to 15) gives key `5d2611d5a4dd2b40b277dfdb5ecf5b49`.
- Screens: `tide`, `moon`. Intervals: 10, 30, 60, 300 seconds. Defaults: both screens, 30 seconds.
- Table `device-settings`, hash key `deviceKey` (string), TTL attribute `ttl`, environment variable `DEVICE_SETTINGS_TABLE`. Items expire 365 days after the last save.
- Firmware: `src/gauge/core/` has no Arduino or LovyanGFX includes, gauge code compiles as C++11, the LED device and `src/services/FetchBackoff.h` don't change. Never flash without the owner's OK for that flash.
- No existing test may change. If one fails, stop and ask the owner.
- Each task runs its platform's lint and tests before its commit (see the root `CLAUDE.md`). Backend coverage stays at 90% or more.

## Review Focus

1. **Storage fails while reading.** GraphQL then answers with `errors` *and* `deviceSettings: null`. Neither client may take that for "nothing stored" (Tasks 4, 5, 9).
2. **The link is opened in a tab that already has the site open.** Only the part after `#` changes, so the page doesn't reload; the gauge must still be linked (Task 5).
3. **The person switches gauges while a request is running.** The late answer must not fill in, or be sent to, the other gauge (Task 6).
4. **One request repeats the new fields hundreds of times under aliases.** That would get around the 100-a-second limit and run up cost; it is refused (Task 4).
5. **The browser can't store anything** (private mode, storage full). The site says the gauge couldn't be remembered, and still works (Tasks 5, 6).

## Decisions made while planning

The owner should object to any of these when reviewing.

- The gauge's check shares the existing tide download task instead of getting its own. The spec's aims hold (off `loop()`, one connection at a time) and it saves 16 KB of memory. A check that comes due during a download waits for it to finish.
- After "Make a new private link" the gauge's page says to unplug the gauge and plug it back in to see the new code. The link itself never appears on that page, because the page is not encrypted.
- If the gauge can't save a secret in flash, its QR code opens its own page, as today.
- "Last sent" times are in the viewer's own time zone.
- API storage errors are logged but reach clients only as "device settings are unavailable", because AWS error text contains account IDs.
- A production smoke check for `deviceSettings` comes in a small follow-up PR. In PR 3 it could run before the backend is live and raise a false alarm.

## Files

| File | Responsibility |
|---|---|
| `infra/terraform/environments/prod/device-settings.test.mjs` | text checks on the Terraform below |
| `backend/internal/device/key.go` | secret and key forms, secret to key |
| `backend/internal/device/store.go` | settings items in DynamoDB |
| `backend/internal/device/service.go` | validation, station lookup, version and expiry |
| `backend/graph/limits.go` | one device settings field per request |
| `web/src/utils/gaugeLink.ts`, `gaugeStorage.ts`, `placeSearch.ts` | link and key; linked gauges in browser storage; Photon |
| `web/src/hooks/useGaugeLinks.ts` | links from the address bar, list of gauges |
| `web/src/context/deviceSettings.ts` | the two GraphQL operations |
| `web/src/components/GaugePanel.tsx`, `PlaceSearch.tsx` | the new UI |
| `firmware/src/gauge/core/DeviceKey.{h,cpp}` | base64url, SHA-256, key |
| `firmware/src/gauge/core/DeviceSettings.{h,cpp}` | request body, answer parsing |
| `firmware/src/gauge/core/CheckPace.{h,cpp}` | when to check |

---

## PR 1

### Task 1: The CI role may manage the new table

**Files:** Modify `infra/terraform/modules/github_actions/main.tf` (the DynamoDB statement). Create `infra/terraform/environments/prod/device-settings.test.mjs`.

- [ ] **Step 1: Write failing tests**, reading the `.tf` file as text the way `outputs.test.mjs` does:
  - `CI role can manage the device-settings table`: the DynamoDB statement's `Resource` list contains `table/device-settings`.
  - `CI role can turn on expiry`: its `Action` list contains `"dynamodb:UpdateTimeToLive"`.
- [ ] **Step 2:** From the repo root run `node --test 'infra/terraform/**/*.test.mjs'`. Expected: the two new tests fail.
- [ ] **Step 3:** Add that action, and the table ARN in the same form as `tide-predictions-cache`. Nothing else: the policy is about 7,100 of the 10,240 characters AWS allows.
- [ ] **Step 4:** Tests pass; `terraform fmt -check -recursive` and `tflint --recursive` are clean; `terraform plan` shows exactly one change, in place, to the `github_actions` role policy.
- [ ] **Step 5:** Commit, push, open PR 1. Stop for the owner's merge, then check that `deploy-infra` succeeded.

## PR 2

### Task 2: Table, Lambda configuration and throttling

**Files:** Modify `infra/terraform/modules/storage/{main,outputs}.tf`, `modules/compute/{main,variables}.tf`, `environments/prod/main.tf`, `docs/architecture.md`. Test: `environments/prod/device-settings.test.mjs`.

**Interfaces — Produces:** storage output `device_settings_table_name`; compute variable of the same name (string, no default); Lambda environment variable `DEVICE_SETTINGS_TABLE`.

- [ ] **Step 1: Write failing tests:**
  - `device-settings table`: resource `aws_dynamodb_table.device_settings` has `name = "device-settings"`, `billing_mode = "PAY_PER_REQUEST"`, `hash_key = "deviceKey"`, and a `ttl` block with `attribute_name = "ttl"`, `enabled = true`.
  - `Lambda can use it`: storage output `dynamodb_table_arns` lists `aws_dynamodb_table.device_settings.arn` (this list feeds the Lambda's policy).
  - `Lambda knows its name`: the `graphql` function sets `DEVICE_SETTINGS_TABLE = var.device_settings_table_name`, and prod `main.tf` passes `module.storage.device_settings_table_name`.
  - `API is throttled`: stage `main` has `default_route_settings` with `throttling_rate_limit = 100` and `throttling_burst_limit = 200`.
- [ ] **Step 2:** Run them; the four new tests fail.
- [ ] **Step 3:** Implement. Tag the table like `tide_predictions_cache`.
- [ ] **Step 4:** Tests, `fmt` and `tflint` pass. `terraform plan` shows `1 to add, 5 to change, 0 to destroy`: the table is added, and the Lambda, its role policy and the API stage change in place. The other two are `module.github_actions`' role and role policy. That module depends on `module.storage`, so its data sources are read only during the apply and some values show as "known after apply"; they should turn out unchanged. Explain this in PR 2's description, for the owner's review. If anything is replaced or destroyed, or those two show any other difference, stop.
  - *Found while building:* `module.www_site` looked up its cache policy ID the same way, but that ID would have been planned as null on the live distribution. It is now written out, so the distribution doesn't change.
- [ ] **Step 5:** Add the table to `docs/architecture.md`. Commit, push, open PR 2. Stop for the owner's merge, then check the deploy and that `https://api.flowebb.com/graphql` still answers a `stations` query.

*Added 2026-12-31:* PR 2's deploy created the table and updated the Lambda, but AWS refused the API stage change because the CI role had no log-delivery permissions. Terraform applies that role after the stage, so two more PRs fix it, each merged and deployed before the next and both before PR 3:
- **PR 2a** (branch `infra/ci-role-log-delivery`): the permissions, plus a temporary `ignore_changes` on the stage's `default_route_settings`.
- **PR 2b** (branch `infra/api-throttle-on`): remove `ignore_changes`, extend the `API is throttled` test to refuse it, and restore the throttling text in `docs/architecture.md`.

## PR 3

### Task 3: Backend, storing device settings

**Files:** Create `backend/internal/device/{key,store,service}.go` with a `_test.go` for each. Modify `backend/internal/station/noaa.go`, `backend/internal/models/interfaces.go`.

**Interfaces — Produces:**

```go
package device

func ValidSecret(s string) bool
func ValidKey(k string) bool            // 32 lowercase hex characters
func KeyFor(secret string) string

type Settings struct {                  // also the DynamoDB item
    DeviceKey, Version, UpdatedAt string
    StationID, StationName, StationState string
    Latitude, Longitude float64
    StandardOffset int                  // NOAA's, a fallback for the current one
    Screens []string
    IntervalSeconds int
    TTL int64                           // `ttl`, Unix seconds
}

type Store interface {
    Get(ctx context.Context, key string) (*Settings, error) // nil, nil if none
    Put(ctx context.Context, s Settings) error
}
func NewDynamoStore(client cache.DynamoDBClient, table string) *DynamoStore

type Service struct { Store Store; Stations models.StationFinder; Now func() time.Time }
func (s *Service) Get(ctx context.Context, key string) (*Settings, error)
func (s *Service) Set(ctx context.Context, secret, stationID string, screens []string, intervalSeconds int) (*Settings, error)

var ErrUnavailable = errors.New("device settings are unavailable")
```

In `models`: `var ErrStationNotFound = errors.New("station not found")`. `FindStation` wraps it (`%w: %s`), so its message stays the same.

`Set` checks in this order: secret, screens, interval, station. Errors a client may see: `invalid device link`, `invalid device key`, `invalid screens`, `invalid interval`, `unknown station`. Anything else is logged, without secret or key, and returned as `ErrUnavailable`. `Version` is 16 random bytes in hex. `UpdatedAt` is UTC RFC 3339. DynamoDB reads are strongly consistent, so the site sees what it just sent.

- [ ] **Step 1: Write failing tests** with a fake store and fake station finder:
  - `TestKeyFor`: the shared example.
  - `TestValidSecret`: the example is valid; empty, 21 characters, 23 characters, a `+`, and a last character of `B` are not.
  - `TestServiceSetSaves`: fields copied from the station, `StationState` is `""` for a nil state, `TTL` is `Now` + 365 days, and `Version` differs between two saves.
  - `TestServiceSetRejects`: a table of no screens, `["tide","tide"]`, `["sun"]`, intervals 0 and 45, a bad secret and an unknown station, each with its message above; nothing is stored.
  - `TestServiceSetStationListFailure`: a finder error other than `ErrStationNotFound` gives `ErrUnavailable`, not `unknown station`.
  - `TestServiceGet`: nothing stored gives nil, nil; an item whose `TTL` has passed gives nil, nil (DynamoDB deletes late); a store error gives `ErrUnavailable`; a malformed key never reaches the store.
  - `TestDynamoStoreRoundTrip`: with a mock client, `Put` then `Get` returns the same value, both calls use the given table, and `ConsistentRead` is true.
  - `TestFindStationNotFound`: `errors.Is(err, models.ErrStationNotFound)`.
- [ ] **Step 2:** `go test ./internal/device/... ./internal/station/...` fails to build.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `go test -race ./...` passes.
- [ ] **Step 5:** Commit.

### Task 4: Backend, the GraphQL fields

**Files:** Modify `backend/graph/schema.graphql`, `graph/schema.resolvers.go`, `graph/resolver.go`, `graph/handler.go`, `cmd/graphql/main.go`, `scripts/init-local-dynamo.sh`, `template.yaml`. Create `graph/limits.go`, `graph/device_settings_test.go`.

**Interfaces — Consumes:** `device.Service` from Task 3. **Produces:** the schema block from the spec's "API (backend)" section, copied exactly; `Resolver.Devices *device.Service` (nil means not configured).

- [ ] **Step 1: Write failing tests**, sending whole requests through `Handler.HandleRequest`:
  - `TestSetThenGetDeviceSettings`: save with the example secret, read with the example key; all fields come back. With `Now` in July and a Boston station, `timeZoneOffset` is -14400; in January it is -18000.
  - `TestDeviceSettingsNothingStored`: `data.deviceSettings` is null and there is no `errors`.
  - `TestDeviceSettingsStorageFailure`: `errors[0].message` is `device settings are unavailable`, and the body contains neither the key nor the store's own error text.
  - `TestDeviceSettingsNotConfigured`: with `Devices` nil both fields give that same error, and `stations` still works.
  - `TestOneDeviceSettingsFieldPerRequest`: two aliased `deviceSettings`, two aliased `setDeviceSettings`, and two hidden in a fragment are each refused with `only one device settings field per request`, and the store is not called. Two aliased `stations` still work.
  - In `cmd/graphql`: `TestInitHandlerWithoutDeviceTable` succeeds with `DEVICE_SETTINGS_TABLE` unset.
- [ ] **Step 2:** Regenerate (`rm -rf graph/generated graph/model && go tool gqlgen generate`); the tests fail.
- [ ] **Step 3:** Implement. The limit is `srv.AroundOperations`, counting with `graphql.CollectFields` so fragments are included. Compute `timeZoneOffset` with the existing `currentOffsetSeconds`. In `main.go`, an unset variable or a failed DynamoDB client leaves `Devices` nil with a logged warning, never a failed start.
- [ ] **Step 4:** Make the local setup script create `device-settings` too (check each table separately; today it exits early if the first exists), and set the variable in `template.yaml`.
- [ ] **Step 5:** Lint, `go test -race ./...` and the coverage command from `backend/CLAUDE.md` (at least 90%) pass. Commit.

### Task 5: Website, links and storage

**Files:** Create `web/src/utils/{gaugeLink,gaugeStorage}.ts`, `web/src/hooks/useGaugeLinks.ts`, and tests in the matching `__tests__/` folders.

**Interfaces — Produces:**

```ts
// gaugeLink.ts
export function parseGaugeHash(hash: string): { kind: 'none' } | { kind: 'bad' } | { kind: 'link'; secret: string };
export function gaugeLink(secret: string): string;          // https://app.flowebb.com/#d=<secret>
export function deviceKey(secret: string): Promise<string>; // crypto.subtle
// gaugeStorage.ts, under localStorage key 'gauges'
export interface Gauge { secret: string; label: string }
export const gaugeStorage: { get(): Gauge[]; set(gauges: Gauge[]): boolean };  // false if it can't be stored
// useGaugeLinks.ts
export function useGaugeLinks(): {
    gauges: Gauge[]; selected: Gauge | null;
    notice: { severity: 'success' | 'error'; text: string } | null;
    select(secret: string): void; rename(secret: string, label: string): void; remove(secret: string): void;
};
```

A new gauge becomes the selected one. Labels: `My gauge`, then `Gauge 2`, `Gauge 3` (the lowest number not in use). Notices: `Your gauge is linked`, `This gauge link isn't complete. Scan the code on the gauge again.`, `This browser can't remember the gauge. Try without private browsing.` In that last case the gauge still works until the page is closed.

- [ ] **Step 1: Write failing tests** (set `crypto.subtle` and `TextEncoder` from Node inside the test files that need them; jsdom has neither):
  - `deviceKey` gives the shared example.
  - `parseGaugeHash`: `''` and `#other` are none; `#d=` and a 21-character secret are bad; the example is a link.
  - `gaugeStorage.get` returns `[]` for missing, broken JSON and non-array data, and drops entries with an invalid secret; `set` returns false when `setItem` throws.
  - The hook: a link on load is saved, selected and removed from the address bar, keeping path and query; a bad link saves nothing, is also removed, and shows its notice; the same link twice leaves one gauge with its label; a `hashchange` event with a second link adds `Gauge 2`; the storage failure shows its notice and still returns the gauge; removing the selected gauge selects another, or null.
- [ ] **Step 2:** `npx jest gauge` fails.
- [ ] **Step 3:** Implement. Clear the address with `history.replaceState(history.state, '', pathname + search)`.
- [ ] **Step 4:** `npm run lint` and `npm test` pass. Commit.

### Task 6: Website, the gauge panel

**Files:** Create `web/src/context/deviceSettings.ts`, `web/src/components/GaugePanel.tsx`, `web/src/components/__tests__/GaugePanel.test.tsx`, `web/src/app/__tests__/pageGauge.test.tsx`. Modify `web/src/app/page.tsx`.

**Interfaces — Consumes:** Task 5; the schema from Task 4. **Produces:**

```ts
// deviceSettings.ts
export interface DeviceSettings {
    version: string; updatedAt: string; screens: string[]; intervalSeconds: number;
    station: { id: string; name: string; state: string };
}
export const DEVICE_SETTINGS_QUERY, SET_DEVICE_SETTINGS_MUTATION;  // gql documents
// GaugePanel.tsx
interface GaugePanelProps {
    links: ReturnType<typeof useGaugeLinks>;
    picked: { id: string; name: string; state: string | null } | null;
    onClearPick: () => void;   // after sending, and when switching gauges
}
```

`GaugePanel` returns null with no gauges and calls Apollo only in an inner component, so the existing page tests need no provider. That inner component has `key={secret}`, so nothing from one gauge survives a switch. Queries use `fetchPolicy: 'network-only'`.

`page.tsx` keeps `pickedStation`, set only in `showNearest` (map tap, Use My Location, place search) and `handleStationSelect` (a pin). The first-load path never sets it. The notice shows at the top, even while the map is loading; the panel goes under the map.

Exact text: `Last sent: Boston, MA (Dec 30, 10:12 AM)` or `Nothing sent yet`; `Station to send: Chatham, MA` or `Pick a station on the map`; button `Send to gauge`; after sending, `Sent. Your gauge checks once an hour while it is online. To change it now, unplug it and plug it back in.`; `Anyone with this link can change this gauge.` beside `Copy private link`; `Remove from this browser`; `Rename`. Interval labels: 10 seconds, 30 seconds, 1 minute, 5 minutes, shown only with two screens ticked, as on the gauge's page.

- [ ] **Step 1: Write failing panel tests** with Apollo's `MockedProvider`:
  - Nothing stored: both screens ticked, 30 seconds, `Nothing sent yet`, Send disabled.
  - Something stored: its station, screens and interval are filled in, and Send is enabled with no pick.
  - A pick shows as the station to send, but no mutation runs until Send is pressed; then its variables are exactly `{ secret, settings: { stationId, screens, intervalSeconds } }`.
  - No screens ticked: Send is disabled.
  - The query fails: `Couldn't load what was last sent.` with a `Try again` button, not `Nothing sent yet`.
  - Sending fails: `Couldn't send. Try again.`, and the pick is kept.
  - Switching gauges while the first query is pending: the late answer never shows, and `onClearPick` was called.
  - Copying fails: the link is shown in a read-only field, to copy by hand.
- [ ] **Step 2: Write failing page tests** (same mocks as `page.test.tsx`, real `useGaugeLinks`): with no gauge there is no panel; with one, the station chosen at first load is not a pick; after a map click it is, and no mutation has run.
- [ ] **Step 3:** Run both; they fail. Implement.
- [ ] **Step 4:** Lint, `npm test` (with `page.test.tsx` unchanged) and `npm run build` pass. Commit.

### Task 7: Website, place search

**Files:** Create `web/src/utils/placeSearch.ts`, `web/src/components/PlaceSearch.tsx` and tests. Modify `web/src/app/page.tsx`.

**Interfaces — Produces:**

```ts
export interface Place { label: string; lat: number; lon: number }
export function searchPlaces(text: string, signal?: AbortSignal): Promise<Place[]>;  // throws on failure
// PlaceSearch prop; resolves to the station now selected, or null
onChoose: (place: Place) => Promise<Station | null>
```

The request is `https://photon.komoot.io/api/?limit=5&lang=en&q=<encoded text>`, given up after 10 seconds. It answers GeoJSON with `[lon, lat]` and allows other sites (checked 2026-12-31). `label` joins the distinct, non-empty values of `name, city, county, state, country` with `, `. The visitor's location is never sent. `page.tsx` passes a function that does what `handleMapClick` does.

Exact text: label `Search a town or place`; button `Search`; `No places found.`; `Place search isn't available right now. You can still use the map.`; `Nearest station: Chatham (1.2 mi away)`, using `formatDistance`; note `Searches are sent to Photon, a map search service. © OpenStreetMap contributors`, the last part linking to `https://www.openstreetmap.org/copyright`.

- [ ] **Step 1: Write failing tests:** latitude and longitude the right way round; label without repeats (`name` and `city` both `Boston`); text encoded (`St. John's & Bay`); non-200, network failure, timeout and a body without `features` all throw; blank text sends nothing; typing alone sends nothing, Enter and the button do; an older search that answers late doesn't replace newer results; choosing a result calls `onChoose` once, clears the list and shows the distance; the failure text appears and the map still works.
- [ ] **Step 2:** Run; they fail. Implement.
- [ ] **Step 3:** Lint, tests and build pass. Commit.

### Task 8: Firmware, the private link and its QR code

**Files:** Create `firmware/src/gauge/core/DeviceKey.{h,cpp}`, `test/native/test_gauge_device_key/test_gauge_device_key.cpp`. Modify `SettingsStore.{h,cpp}`, `screens/SystemScreens.{h,cpp}`, `SettingsServer.{h,cpp}`, `web/page.html`, `main.cpp`.

**Interfaces — Produces:**

```cpp
// DeviceKey.h
std::string base64url(const uint8_t* data, size_t len);  // unpadded
std::string sha256Hex(const std::string&);
bool validSecret(const std::string&);
std::string deviceKey(const std::string& secret);
extern const char* const DUMMY_SECRET;                   // 22 'A's
// SettingsStore, NVS keys "link" and "linkVer"
std::string loadSecret();                    // "" if none or not valid
bool saveSecret(const std::string&);
std::string loadHandledVersion();
bool saveHandledVersion(const std::string&);
// SettingsServer::Hooks
std::function<bool()> newLink;               // POST /api/link/new
```

SHA-256 is written out in `core/` (about 60 lines) because the native tests can't use the chip's library.

- [ ] **Step 1: Write failing native tests:** SHA-256 of `""`, `"abc"` and a 56-byte string (padding spills into a second block) match published values; the shared example, both as bytes 0 to 15 to secret and as secret to key; `validSecret` rejects the same cases as Task 3; `DUMMY_SECRET` is valid.
- [ ] **Step 2:** `pio test -e native -f native/test_gauge_device_key` fails to build. Implement, and it passes.
- [ ] **Step 3: Secret.** In `loop()`, the first time Wi-Fi is online and none is stored, make one from `esp_fill_random` (truly random only while the radio is on), save it, and keep it and its key in memory. Use it only if it was saved.
- [ ] **Step 4: Screen.** `settingsLink` also takes the text for the code: the website link, or `http://<ip>/` without a secret. `draw()` gets the secret as a parameter, as it does the PIN, and the screenshot path passes `DUMMY_SECRET`. The code is 29 modules at 4 px with a 16 px margin: a 148 px white square, starting point x 46, y 44, with the address and host name below. All text must stay inside the round screen.
- [ ] **Step 5: New link.** The endpoint calls `refuseOtherSites()` first and answers `{}`, or 500 `Could not save`. The page gets a `Make a new private link` button that first asks `Make a new private link? Every phone and browser linked to this gauge will be cut off.` and then says `Done. To see the new code, unplug the gauge and plug it back in.`
- [ ] **Step 6:** `pio test -e native`, `node --test test/web/search.test.mjs`, `pio run -e gauge` and `pio run` succeed. Search the diff for `Serial` lines and confirm none prints the secret, key or link. Commit.

### Task 9: Firmware, when to check and what the answer means

**Files:** Create `firmware/src/gauge/core/{DeviceSettings,CheckPace}.{h,cpp}` and native tests `test_gauge_device_settings`, `test_gauge_check_pace`.

**Interfaces — Consumes:** `parseSettings`, `fetchRetryDelayMs` and its constants, `ElapsedMs`. **Produces:**

```cpp
// DeviceSettings.h
std::string deviceSettingsRequestBody(const std::string& key);  // key as a GraphQL variable
enum class CheckKind { Failed, Nothing, Settings, Unusable };
struct CheckAnswer { CheckKind kind = CheckKind::Failed; std::string version; GaugeSettings settings; };
// `current` supplies the screens if the answer names none this gauge knows.
CheckAnswer parseDeviceSettings(const char* json, size_t len, const ScreenInfo* known, int knownCount,
                                const GaugeSettings& current);
// CheckPace.h
constexpr uint32_t CHECK_EVERY_MS = 3600000, CHOOSING_EVERY_MS = 5000, CHOOSING_FOR_MS = 600000;
class CheckPace {
public:
    bool due(uint32_t nowMs, bool choosing);
    void ended(bool answered, uint32_t nowMs, uint32_t random);
};
```

Kinds: any `errors` in the answer, unreadable JSON or a missing `data` is `Failed`. A null `deviceSettings` without errors is `Nothing`. A version with settings that `parseSettings` refuses is `Unusable`, which still carries the version.

Pace: due at once after power-up. After the first answer, the next is a random 0 to 3,600 s later, then hourly from there; that is what spreads gauges out. While choosing, every 5 s for the first 10 minutes. After a failure, `fetchRetryDelayMs(failures, FETCH_RETRY_BASE_MS, FETCH_RETRY_MAX_MS)`, also while choosing.

- [ ] **Step 1: Write failing tests:**
  - Request body: valid JSON, the key only under `variables.key`, never in `query`.
  - Parsing: a full answer; null; errors together with null is `Failed`; cut-off JSON at every length is never `Settings` or `Nothing`; screens `["sun","moon"]` become `["moon"]`; `["sun"]` keeps `current`'s; a 13-character station ID is `Unusable` with its version.
  - Pace: due at 0; not due just before and due at the random time, for randoms 0, 1 and `UINT32_MAX`; then due each 3,600,000 ms; choosing gives 5 s, and hourly again after 10 minutes; failures wait 1, 2, 4, 8, 15, 15 minutes, and one answer ends that; correct across the `millis()` wrap.
- [ ] **Step 2:** Run; they fail to build. Implement; `pio test -e native` passes. Commit.

### Task 10: Firmware, checking in the background and applying

**Files:** Modify `firmware/src/gauge/TideClient.{h,cpp}`, `TideFetcher.{h,cpp}`, `main.cpp`. Docs as listed in Step 5.

**Interfaces — Consumes:** Tasks 8 and 9. **Produces:**

```cpp
// TideClient: the HTTP status, 0 or less if nothing answered, or CONNECTION_BUSY.
constexpr int CONNECTION_BUSY = -1000;
int fetchDeviceSettings(const std::string& key, std::string& answer);  // 10 s quiet limit
// TideFetcher: the same single job slot also carries checks
struct CheckResult { std::string key; int code; std::string answer; };
bool startCheck(const std::string& key);
bool takeCheck(CheckResult& out);
```

`take` and `takeCheck` each leave the other's result in place. `fetchDeviceSettings` doesn't wait for the connection: if the station list has it, it returns `CONNECTION_BUSY`, which is neither a failure nor an answer, and the check is tried again 10 s later.

- [ ] **Step 1: Start.** In `loop()`, inside the existing `if (shortRunOver)` block and before `startDownload`: start a check if online, there is a key, the fetcher is not busy and `CheckPace::due`. `choosing` is `!settings.hasStation()`.
- [ ] **Step 2: Finish.** Any HTTP answer restarts `sinceContact`. Ignore the answer if its key is no longer the gauge's. `Nothing`, or the version already handled: no change. `Settings`: `applySettings`, and only if that saved, `saveHandledVersion`; if it didn't save, count it as a failure. `Unusable`: `saveHandledVersion` only. Settings before version, so a power cut can only repeat the same change.
- [ ] **Step 3: Log** only the HTTP status and `applied`, `nothing new` or `can't use these settings`, plus the free heap and stack line the other requests print.
- [ ] **Step 4:** `pio test -e native`, `pio run -e gauge` and `pio run` succeed. Confirm by reading that nothing on the check's path blocks `loop()`. Commit.
- [ ] **Step 5: Docs.** Use the next free decision number for "Device settings are stored by the API under a hash of a private link", covering the choices in the spec and "Decisions made while planning" above, with a "Not checked on a board yet" list from the spec's Testing section. Amend 0026 (the gauge reads `deviceSettings`) and 0049 (website setup, QR code, check traffic). Update `docs/architecture.md`, the decisions index, the root `CLAUDE.md` key decisions, and the README and `CLAUDE.md` of `backend`, `web` and `firmware`. Run `bash scripts/check-repo-rules.sh`. Commit.
- [ ] **Step 6:** Whole-branch review, then open PR 3 and work through both automated reviews. Stop for the owner's merge.

## After the merge

1. Check all deploys and the smoke test. Send settings with a made-up secret from the live site, and read them back.
2. With the owner's OK to flash, and after the older board checks from ADR 0049 and 0052: iPhone scans the new code; a change arrives after a replug and at the hourly check; the screen keeps moving during checks; internet off and on; a new link cuts off the old one; heap and restarts overnight. Record results in the new decision record.
3. Follow-up PR: a smoke check that `deviceSettings` with an unused key is null without errors.
