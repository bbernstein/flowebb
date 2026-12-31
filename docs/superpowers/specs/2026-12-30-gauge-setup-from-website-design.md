# Set up the tide gauge from the FlowEbb website: design

**Status:** approved by the owner on 2026-12-30, including the three-PR rollout.
Not built yet. Comes after `2026-12-30-gauge-offline-season-design.md`.

**Date:** 2026-12-30

Items marked *(my call)* were chosen by Claude, not the owner.

## Intent

The owner of a gauge should be able to choose its station on a real map, with
their current location and zooming, and find distant places by town name.
Station names are often little-known bays or rivers, so searching station names
is not enough. The website is the first step. A phone app that wraps the same
web app comes later, so what is built here must be reusable by it.

## Goals

- Scan a QR code on the gauge and land on app.flowebb.com, linked to that gauge.
- Pick a station on the map and send it, with the screen choices, to the gauge.
- Find a place anywhere by name on the website map.
- Works away from home once linked, and for more than one gauge per browser.
- The gauge keeps working, with its last settings, when FlowEbb is unreachable.

## Non-goals

- The phone app, the LED device, user accounts, Wi-Fi setup from the website.
- Showing on the website whether the gauge is online or what it shows now. The
  site shows only what was last sent from FlowEbb.
- A map on the gauge's own page, and changing how many pins the web map shows.

## Must not happen

- The gauge freezing its screen while it checks for settings.
- A wrong or default station appearing without someone choosing it.
- The private link appearing in logs, screenshots, the repo or a server address.
- Older firmware breaking, or a gauge nobody has linked changing its settings.

## Approaches considered

- **Through the FlowEbb API (picked by the owner, 2026-12-30).** Works from the
  website and later apps, at home or away. FlowEbb stores a setting per gauge.
- **Map on the gauge's own page, plus a location helper page.** Stores nothing,
  but works only on the home Wi-Fi and builds a second map.
- **A link from the website to the gauge's page with the station filled in.**
  Smallest, but same Wi-Fi only and an extra step.

Full list: `2026-12-29-device-setup-options.md`.

## What the owner sees

On the gauge, at "Choose your station" and for 20 seconds after each power-up,
the QR code now opens the website. The gauge's own address stays below as text.

```
        Choose your station
           [ QR code ]
      or  192.168.1.23
      flowebb-xxxxxx.local
```

On the website, a new search box above the map, for everyone, and a gauge panel
that appears only in a browser that has a linked gauge:

```
Tide Stations   [Use My Location]
[ Search a town or place          ] [Search]
+------------------------------------------+
|                  map                     |
+------------------------------------------+

Tide gauge: [ My gauge v ]
Last sent: Boston, MA (Dec 30, 10:12 AM)
Station to send: Chatham, MA   <- the station picked on the map
Screens: [x] Tide chart  [x] Moon   Change every [30 seconds v]
[ Send to gauge ]
Rename · Copy private link · Remove from this browser
```

1. Scanning opens the site. It says "Your gauge is linked" and shows the panel.
2. Picking a place, a pin or a search result works as it does today and never
   changes the gauge by itself. Only "Send to gauge" does.
   "Station to send" starts as the last one sent, and changes only when the
   person picks something: a pin, a tap on the map, a search result or "Use My
   Location". The site also selects a station by itself when it opens; that one
   never counts, or a gauge could get a station nobody chose. With nothing sent
   or picked yet it says "Pick a station on the map" and Send is disabled.
   Switching gauges starts again from that gauge's last sent station *(my call)*.
3. After sending: "Sent. Your gauge checks once an hour while it is online. To
   change it now, unplug it and plug it back in."

## The private link

- The gauge makes a random 128-bit secret with the hardware random generator,
  once Wi-Fi is on, and keeps it in flash under its own key. Written in
  unpadded base64url it is 22 characters.
- 128 random bits is slightly more than a random GUID (122) and shorter to
  write (22 characters against 36), which keeps the QR code easy to scan. At the
  API's limit of 100 guesses a second, with a million gauges in use, finding any
  one link would take on average more than 10^22 years. So it needs no expiry.
  The real risk is someone sharing or seeing the link, which is why it can be
  replaced.
- The QR code holds `https://app.flowebb.com/#d=<secret>` (49 characters). The
  part after `#` is never sent to a server. That length needs a 29x29 code,
  drawn at 4 px per module with a 4-module margin (148 px), which fits the
  round LCD.
- Whoever has the link can set that gauge. This matches today's rule that anyone
  on the home Wi-Fi can.
- **Key:** the first 32 hex characters of SHA-256 over the 22 ASCII characters.
  The API stores and looks up settings by key only. The gauge sends only the
  key, so its traffic, whose certificates it does not check (ADR 0049), never
  reveals the secret. The key can read settings but not change them.
- "Make a new private link" on the gauge's own page replaces the secret, which
  cuts off every browser linked before. The gauge keeps its current settings.
  Clearing Wi-Fi does not change the secret, so a changed router or a gauge
  prepared as a gift keeps its link *(my call)*.
- Never print the secret or the key over serial. Screenshots draw a dummy link,
  as they already do for the pairing PIN.

## API (backend)

Additions only; no existing field changes.

```graphql
type Query {
    deviceSettings(key: String!): DeviceSettings      # null if none are stored
}

type Mutation {
    setDeviceSettings(secret: String!, settings: DeviceSettingsInput!): DeviceSettings!
}

input DeviceSettingsInput {
    stationId: ID!
    screens: [String!]!
    intervalSeconds: Int!
}

type DeviceSettings {
    version: String!          # new random value on every save
    updatedAt: String!        # UTC, RFC 3339
    station: DeviceStation!
    screens: [String!]!
    intervalSeconds: Int!
}

type DeviceStation {
    id: ID!
    name: String!
    state: String!            # "" if none
    latitude: Float!
    longitude: Float!
    timeZoneOffset: Int!      # in effect now
}
```

- `setDeviceSettings` checks the secret's form, finds the station in the
  station list (unknown station is an error), and accepts only what the gauge
  does: screens `tide` and `moon` with no repeats and at least one; interval 10,
  30, 60 or 300. Saves replace the whole setting; the last save wins.
- The station's details are copied into the stored item, so a gauge's check
  never needs NOAA or the station list. The current offset is computed on read.
- Clients pass the secret and key as GraphQL variables, never in the query
  text, because the server keeps parsed queries in memory. Never log either.
- A storage failure is an error, never null: null means "nothing stored". If
  the table or its configuration is missing, only these two fields fail; tides
  and stations keep working.

## Storage and AWS (infra)

- New on-demand DynamoDB table `device-settings`, keyed by `deviceKey`, with a
  `ttl`. An item expires one year after its last save *(my call)*. The gauge has
  its own copy, so expiry changes nothing on it; the website then says nothing
  has been sent.
- The table name reaches the Lambda as an environment variable.
- Throttle the API stage at 100 requests a second, burst 200 *(my call)*.
  Anyone can call the API and saving needs no account, so this caps the cost of
  abuse. It covers the whole API, so a flood could also slow the website. 1,000
  gauges checking hourly need under 1 a second.
- The CI role may manage only the tables named in its policy, and lacks
  `UpdateTimeToLive`. It needs the new table and that permission first.

## Website

- On load, read `#d=`, check its form, save the gauge in browser storage
  (secret, label, default "My gauge", then "Gauge 2"), and remove it from the
  address bar. A malformed link shows a message and saves nothing. Opening the
  same link again adds nothing.
- The panel reads `deviceSettings` with the key, computed in the browser, to
  fill in "Last sent" and the screen choices. With nothing stored it shows both
  screens and 30 seconds, the gauge's own defaults.
- "Copy private link" is for a second phone or a household member, with the note
  "Anyone with this link can change this gauge."
- Safari can clear a site's storage after about a week without a visit. The
  link then has to be opened or scanned again; unplugging and replugging the
  gauge shows the code. The later phone app removes this limit.
- **Place search:** Photon (`photon.komoot.io`), a free OpenStreetMap search
  with no uptime guarantee. It searches on Enter or the button, not on every
  keystroke, and lists up to 5 results. Choosing one does what a map tap does
  today: moves the map and selects the nearest station (ADR 0029), with its
  distance shown. Keep the service behind one small module so it can be
  swapped, and show the OpenStreetMap credit. If it fails: "Place search isn't
  available right now. You can still use the map."
- What a visitor types goes to Photon. Say so beside the box.

## Gauge (firmware)

- **Checking:** once an hour (owner, 2026-12-30), at a random minute each gauge
  picks for itself, so gauges don't all ask together. Also once right after it
  joins Wi-Fi at power-up, and every 5 seconds while "Choose your station" is
  showing, for its first 10 minutes. Failures back off with `FetchBackoff` and
  never restart the gauge or show an error. It never starts in the first
  10 seconds after power-up, like other requests.
- **Unlinked gauges check too** *(my call)*. The gauge can't tell whether anyone
  has opened its link, and slowing down would delay the first send.
- **No freezing:** the request runs in its own task, off `loop()`. It hands its
  answer to `loop()`, which alone applies settings. Only one secure connection
  is open at a time, to limit memory: a tide fetch, a station list request and a
  check never overlap, and a check gives way.
- **Applying:** the gauge remembers the last `version` it handled, in flash. A
  different one is checked by the same rules as the local page, then saved and
  shown by the same path (`applySettings`). Station and version are saved so
  that a power cut can only cause the same settings to be applied again.
  Settings it can't accept are skipped once, not retried forever; screens it
  doesn't know are dropped, and if none are left it keeps its current ones.
- **Two places to change settings:** the gauge applies any website setting it
  hasn't seen yet. A change on its own page stays until the next one arrives. So
  if the gauge was offline when the website sent, that setting replaces a
  local change made in the meantime. Accepted, because comparing times would
  need a clock that may not be set *(my call)*. Null changes nothing.
- An answer for an old key (the link was replaced during the check) is ignored.
- The gauge's own page keeps everything it has, and gains "Make a new private
  link". That request needs the `X-FlowEbb` header like other changes.

## Privacy and cost

- FlowEbb stores a key, a station, screen choices and a time. No name, email or
  location. API Gateway already logs the internet address of every request;
  hourly checks mean every gauge with this firmware appears in those logs
  regularly, linked or not.
- One check an hour is about 730 requests a month per gauge: well under 1 US
  cent a month at list prices, to confirm while planning.

## Testing

- Backend: unit tests with a fake store: validation, unknown station, storage
  failure versus nothing stored, missing configuration. Coverage stays at 90%.
- The key calculation has one shared example (secret and expected key) tested in
  Go, TypeScript and the native firmware tests, so the three can't drift apart.
- Website: link handling, panel states, place search with failures, and that
  picking a station never sends.
- Firmware native tests: when to check, version handling, parsing, unknown
  screens. Both builds compile.
- On the board, with the owner's OK to flash: iPhone scans the new code; a
  change arrives after a replug and at the hourly check; the screen keeps moving during checks;
  internet off and on; replacing the link; heap and restarts overnight.

## Rollout

The root rule is one PR per feature, but merging deploys infra, backend and web
at the same time, and the CI role must be extended before it can create the
table. So (approved by the owner):

1. **PR 1, infra:** extend the CI role.
2. **PR 2, infra:** the table, Lambda access and configuration, throttling.
3. **PR 3, backend, web and firmware.** The website may show a send error for the
   few minutes until the backend is live.

Infra PRs fail `infra-plan` by design and need the owner's admin merge. Flash the
gauge last. Its unfinished board checks from ADR 0049, mainly pairing, Wi-Fi
reset and the overnight run, should be done first, so a new fault can be told
from an old one.

Docs in the same PRs: a new decision record for device settings in the API,
amendments to 0026 and 0049, `docs/architecture.md`, and the platform READMEs
and `CLAUDE.md` files.

## Left to the builder

Component and file names, exact layout and wording within the sketches, task
size and priority, connection reuse, and how the store is wired into the
resolver.
