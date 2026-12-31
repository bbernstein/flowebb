# Choosing a device's tide station: options

**Status:** options for the owner to choose from. Nothing is approved or built.

**Date:** 2026-12-29

## What the owner wants

- Pick a station on a zoomable map with pins, showing the current location.
- Find a distant station by place name. Station names are often little-known
  bays or rivers, so searching station names is not enough.
- A native iPhone and Android app that is both the mobile FlowEbb and the way to
  configure a device.
- Configuration from the web app too, if possible.

## Today

- Gauge: a settings page served by the device over plain HTTP, with search by
  station name, state or ID (ADR 0049). Wi-Fi is set up with Espressif's
  Bluetooth app.
- LED device: the station is compiled in (`firmware/src/config/config.h`).
- Website: map and "Use my location", but no place search.
- API: read-only. No mutations, user accounts or devices.

There are two separate choices: how the setting reaches the device, and where
the person picks the station.

## Choice 1: how the setting reaches the device

| | Path | Website | iPhone app | Android app | Away from home | LED device | Main cost |
|---|---|---|---|---|---|---|---|
| 1 | FlowEbb API: the device asks for its setting | yes | yes | yes | yes | possible | first stored data and writes in the API; device polling |
| 2 | Home Wi-Fi, straight to the device | no (HTTPS page to HTTP device) | yes | yes | no | needs a server added | local-network permission in the apps |
| 3 | Link that opens the device's own page with the station filled in | yes | yes | yes | no | needs a server added | extra tap; same Wi-Fi |
| 4 | Bluetooth | Chrome-type browsers only, not Safari on iPhone | yes | yes | no | needs Bluetooth added | the gauge uses Bluetooth only while pairing today |
| 5 | USB cable | desktop Chrome-type browsers only | no | no | no | yes | needs a computer |

Path 1 without accounts: the device makes a long random secret and shows a QR
code that opens `https://app.flowebb.com/...#<secret>`. Whoever has the link can
set that device. The API stores only a hash of the secret with the station and
screen choices. The LED device has no screen, so its link would have to come
another way, such as a label or serial output.

Path 1 needs care on the gauge: API calls block its loop today, so polling must
not freeze the screen. It also needs rate limits, a way to reset the secret, and
a rule for which change wins if the local page is used too.

## Choice 2: where the person picks the station

| | Place | Current location | Place search | Work |
|---|---|---|---|---|
| A | Map on the gauge's own page | no (HTTP page) | yes, to add | firmware |
| B | A, plus a FlowEbb page that gets the location and returns | yes | yes, to add | firmware, small web |
| C | app.flowebb.com | yes | yes, to add | web, plus path 1 or 3 |
| D | C made installable to the home screen (PWA) | yes | same as C | small on top of C; no app stores |
| E | One app for both phones that wraps the web app (Capacitor) | yes | same as C | medium; reuses `web/`; adds Bluetooth and home Wi-Fi access |
| F | One app for both phones, new screens (React Native or Flutter) | yes | to build | large; map, chart and screens rebuilt |
| G | Two native apps (Swift and Kotlin) | yes | to build | largest; the best platform fit, such as widgets and Apple Watch |

E, F and G need Apple and Google developer accounts, store review and ongoing
releases. An app can also do the Bluetooth Wi-Fi setup itself, replacing
Espressif's app. The root `CLAUDE.md` currently expects Swift apps in
`apps/ios/`, so E or F would need a decision record.

## Extras that fit with any choice

- Suggest a nearby station from the device's internet address. Approximate, so
  a suggestion to confirm, never a silent default (ADR 0049).
- Prepare a gift: set the station before giving the device away (path 1).

## Considered and dropped

- Picking on the gauge itself: no touch, and the frame covers the buttons.
- Smart-home apps (Matter, HomeKit): no usual place for a tide station and map.
- A setup Wi-Fi network run by the device: the phone may have no internet while
  joined to it, so no map.

## Recommendation

Path 1, built in stages. Each stage is its own design and is useful by itself:

1. **Website configures the gauge (path 1 + C).** Place search on the web map,
   device settings in the API, QR code and polling on the gauge.
2. **Phone app (E)**, wrapping the same web app, with Wi-Fi setup built in.
3. **LED device** on the same path, if wanted.

Keep the gauge's own page as the fallback when FlowEbb can't be reached.

Why: it is the only path that works from the website and both apps, and the map
is built once. The cost is that FlowEbb stores a setting per device and the
device depends on the API for remote changes.

If FlowEbb should store nothing, use B now, and an app using path 2 later. The
website then cannot set the device directly, only through path 3.

## To check before designing

- Photon (place search) has no uptime guarantee and only "be fair" usage terms.
- App store rules for apps that wrap a website.
- API access from the wrapped app: the API allows browser calls only from the
  FlowEbb site.
- API cost and delay for a given polling interval.
