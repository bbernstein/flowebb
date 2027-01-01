# 0053: Device settings are stored by the API under a hash of a private link

**Status:** Accepted (firmware part not yet tried on a board)

**Date:** 2026-12-31

## Context

The tide gauge ([0049](0049-gauge-round-display-firmware.md)) could be set up only
on its own page, from a phone on the same Wi-Fi, by searching station names.
Those are often little-known bays or rivers. The website has a map and can use
the visitor's location, but there are no user accounts, and the website cannot
reach a gauge at home. A later phone app should be able to use the same parts.

## Decision

The website saves settings through the FlowEbb API, and the gauge asks the API for
them. A random secret made by the gauge says which gauge is meant.

### The private link

- The gauge makes 16 random bytes once Wi-Fi is on and keeps them in flash as 22
  characters of unpadded base64url. Its QR code opens
  `https://app.flowebb.com/#d=<secret>`. The part after `#` never reaches a server,
  and the site takes it out of the address bar and keeps it in browser storage.
- **Key:** the first 32 hex characters of the SHA-256 of those 22 characters. The
  API stores and finds settings by key only. The gauge sends only the key, because
  it does not check certificates. The key can read the settings, not change them.
  Backend, web and firmware compute it separately and test the same example.
- Whoever has the link can change the gauge, so it does not expire but can be
  replaced: "Make a new private link" on the gauge's own page cuts off every browser
  linked before. The page is not encrypted, so it never shows the link; it says to
  unplug the gauge and plug it back in to see the new code. Clearing the Wi-Fi
  keeps the link.
- If the gauge can't save a secret, its QR code opens its own page, as before.
- Never log or print the secret or the key. Screenshots show a made-up link.

### API and storage

- `setDeviceSettings(secret, settings)` checks everything against what the gauge
  can do and replaces the whole setting; the last save wins.
  `deviceSettings(key)` returns it, or null if nothing is stored. A failure is
  always an error, never null, so an outage can't look like "nothing sent".
- The station's details are copied into the item, so a check needs neither NOAA nor
  the station list. The time zone offset is computed on each read.
- The DynamoDB table `device-settings` drops an item one year after its last save.
  The gauge has its own copy, so that changes nothing on it.
- If the table or its configuration is missing, only these two fields fail.
- One device settings field per request. With aliases, one request, which the rate
  limit counts once, could otherwise read or write many items.
- **What the logs and errors leave out.** Clients send the secret and key as
  variables, because parsed queries stay in memory
  ([0041](0041-gqlgen-builtin-query-cache.md)). Storage errors are logged with both
  removed and reach clients only as "device settings are unavailable", because
  AWS error text can hold account details. For a panic that isn't a Go runtime
  error only its type is logged, not its value. A request body that can't be decoded
  is not repeated in the answer.
- Accepted: a secret typed into the query text itself can come back in an error to
  the one who sent it. It is not logged, and our clients don't do that.

### Rate limit

- API Gateway limits every route to 100 requests a second, with bursts of 200.
  Saving needs no account, so this slows abuse. These are targets,
  not hard caps. They cover the whole API, so a flood could also slow the website.
- Deleting the throttle block from Terraform does not lift the limits, because the
  provider ignores its absence. Set higher numbers instead, never 0.
- Updating a stage that writes access logs needs CloudWatch log-delivery permissions,
  even if logging doesn't change. The first deploy of the limits failed for lack of
  them.
- Terraform updates the CI role after the API stage, so a change that needs new
  permissions for the role can't be in the same deploy as those permissions. Deploy
  the permissions first. The table, the permissions and the limits took four infra
  PRs.

### Website

- A panel under the map appears only in a browser with a linked gauge. Picking a
  station never changes the gauge; only "Send to gauge" does. A station the site
  selected by itself is never offered for sending.
- With several gauges and none chosen on this visit, the one linked last is
  selected. After a new private link the older entry is the dead one.
- If the last sent settings can't be loaded, the send controls stay hidden and the
  panel offers to try again. Otherwise someone could replace settings they haven't
  seen.
- "Last sent" is in the viewer's own time zone, unlike tide times
  ([0011](0011-web-displays-station-local-time.md)).
- **Place search** uses Photon (`photon.komoot.io`), a free OpenStreetMap search
  with no promise of uptime, behind `web/src/utils/placeSearch.ts`. It searches on
  Enter or the button, not while typing, and says beside the box where the text
  goes. It asks for 20 places, drops repeated labels, puts US places first and shows
  5: asking for only 5 missed Chatham, MA. Choosing a place works like a map click
  ([0029](0029-auto-select-nearest-station.md)). If Photon fails, the map still
  works.

### When the gauge checks

- Once after joining Wi-Fi at power-up, then hourly, linked or not: the gauge can't
  tell if anyone has opened its link. While it says "Choose your station", every 5 s
  for the first 10 minutes. Never in the first 10 seconds after power-up.
- The first hourly wait is random, from 0 to 60 minutes, and again after the 5 s
  checks. Otherwise gauges powered up together would keep asking together.
- After failures it waits 1 minute, doubling to 15 (`FetchBackoff`). It never
  restarts or shows an error. Any HTTP answer counts as contact with FlowEbb for the
  daily radio restart ([0052](0052-gauge-offline-season.md)).
- Checks run in the tide download task, not their own, which saves 16 KB of memory.
  A check that comes due during a download waits for it. One that is due goes before
  the next download, which waits for that one check.
- If the station list has the connection, the check gives way and tries again after
  10 s. That is neither a failure nor an answer. Opening the gauge's own page also
  holds off new checks for 10 s, because the page then asks for the station list.
  Opening it again and again holds a check for a minute at most.
- It stops reading an answer at 4 KB.

### What the gauge does with an answer

- It remembers the `version` it last dealt with. A new one goes through the same
  checks and the same `applySettings` as its own page. Settings are saved before the
  version, so a power cut can only repeat the same change.
- Settings it can't accept are skipped once. Screens it doesn't know are dropped; if
  none are left it keeps its current ones.
- If the settings can't be saved, it tries again later. If only the version can't be
  saved, it is remembered until a restart, so that hourly checks don't keep undoing
  a change made on the gauge's own page. After a restart those settings are applied
  once more.
- An answer for an old key is ignored, and a new link is checked at once.
- **Two places to change settings:** the gauge applies any website setting it hasn't
  seen, even over a newer change made on its own page while it was offline.
  Comparing times would need a clock that may not be set.

## Alternatives rejected

- **A map on the gauge's own page, with a helper page for location.** Stores
  nothing, but works only on the home Wi-Fi and needs a second map.
- **A link from the website to the gauge's page with the station filled in.** The
  smallest, but same Wi-Fi only and one more step.
- **User accounts.** Far more to build, and personal data to look after.
- **Sending the secret from the gauge.** It would cross a connection whose
  certificate isn't checked.
- **A separate task for checks.** Another 16 KB stack for a request an hour.

## Platforms

backend, web, infra, firmware (the gauge only). The schema gains two fields and
their types; nothing existing changed.

## Consequences

- After a new private link, the old entry stays on the website until someone removes
  it. Sending to it still says "Sent", although no gauge reads it: the API can't
  tell which links are in use.
- The gauge doesn't check certificates, so someone on the network path could fake an
  answer and change its station or screens. That is close to the existing rule that
  anyone on the home Wi-Fi can change the gauge. They can't get the secret this way.
- Anyone can save settings under made-up secrets. The rate limit slows such abuse but
  doesn't cap its cost. A billing alarm would be a sensible follow-up.
- FlowEbb stores a key, a station, screen choices and a time for each gauge someone
  sent settings to. API Gateway logs the internet address of every request, so every
  gauge with this firmware appears there about once an hour, linked or not.
- What a visitor types into the place search goes to Photon.
- A station change arrives within about an hour, or after unplugging the gauge.
- Safari can clear a site's storage after about a week without a visit. The gauge's
  code then has to be scanned again.
- If reading the secret from flash fails once and writing then works, the gauge
  replaces a good link, and it has to be scanned again.
- The station list for the gauge's own page waits up to 15 s for a check, as it does
  for a download, and the screen stands still meanwhile.
- The smoke test ([0047](0047-post-deploy-smoke-test.md)) checks that `deviceSettings`
  with an unused key is null without errors. It came in a later PR, because it could
  have run before the backend was live. It doesn't test saving, which would leave
  items in the production table.

## Not checked on a board yet

None of the firmware part has been run on a board.

- An iPhone scans the new code, drawn at 4 px a module, on the round screen.
- The smaller title above the code is easy to read.
- Settings sent from the website arrive after unplugging and plugging in, and at the
  hourly check.
- The screen keeps moving during checks.
- Free heap, and free stack of the download task, during a check.
- Opening the gauge's own page while it says "Choose your station": the station list
  loads although checks run every 5 s.
- Internet off and on again.
- A new link cuts off the old one, and survives a restart and a Wi-Fi reset.
- What the gauge does when a flash write really fails.
- Heap and restarts overnight.

The older checks in 0049 and 0052 come first, so that a new fault can be told from an
old one.

## Source

Design in `docs/superpowers/specs/2026-12-30-gauge-setup-from-website-design.md` and
the plan `docs/superpowers/plans/2026-12-31-gauge-setup-from-website.md`.
