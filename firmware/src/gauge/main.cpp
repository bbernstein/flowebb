// FlowEbb tide gauge: round 240x240 LCD (Waveshare ESP32-S3-LCD-1.28).
#include <Arduino.h>
#include <WiFi.h>
#include <esp_system.h>
#include <esp_timer.h>
#include <time.h>

#include <cmath>
#include <cstring>
#include <vector>

#include "Board.h"
#include "RtcClock.h"
#include "SettingsServer.h"
#include "SettingsStore.h"
#include "TideClient.h"
#include "TideFetcher.h"
#include "TideStore.h"
#include "WifiSetup.h"
#include "core/ChartMath.h"
#include "core/CheckPace.h"
#include "core/DeviceKey.h"
#include "core/DeviceSettings.h"
#include "core/DownloadPace.h"
#include "core/ElapsedMs.h"
#include "core/RetryTiming.h"
#include "core/View.h"
#include "core/WeekPlan.h"
#include "screens/Screen.h"
#include "screens/SystemScreens.h"

static const int BOOT_BUTTON = 0;
static const uint32_t HOLD_TO_FORGET_MS = 3000;
static const uint32_t REDRAW_MS = 1000;
static const uint32_t DEMO_MS = 60000;
static const uint32_t HEALTH_LOG_MS = 600000;
// A nearly full moon closer than NEAR_MOON_KM, so the amber glow can be checked.
static const int64_t DEMO_MOON_TIME = 1798345600;

// The station list is a secure request on loop()'s stack, which needs this much.
SET_LOOP_TASK_STACK_SIZE(16 * 1024);

static Board lcd;
static LGFX_Sprite canvas(&lcd);

static GaugeSettings settings;
static TideSeries tides;                   // the stored ones around now
static int64_t tidesTakenAt = 0;           // when they came out of the store
static DownloadPace downloadPace;
static bool tideTried = false;             // a request for this station has finished
static bool stationSavedThisBoot = false;  // the owner just used the page

// FlowEbb last answered (or power-up, or when a station was first chosen), and
// the Wi-Fi radio last started.
static ElapsedMs sinceContact, sinceRadioStart;

// The private link's secret, only ever one that is saved in flash, and its key.
// Both are "" until the first join, or if it can't be saved. For the LCD and
// FlowEbb only: never log, print or serve them.
static std::string linkSecret, linkKey;
static CheckPace checkPace;         // for settings sent from the website
static std::string handledVersion;  // of the last ones dealt with

// The screens picked in settings, in that order. `rotation` indexes this list.
static const Screen* chosen[MAX_SCREENS];
static int chosenCount = 0;
static Rotation rotation;

// Made-up data for checking the layouts; null shows the real thing. It ends by
// itself, so a gauge is never left showing a made-up tide.
static const Screen* demo = nullptr;
static uint32_t demoStartedAt = 0;
static TideSeries demoTides;

static bool redrawNow = true;

// What is on the LCD: a full-screen state, or one screen when view is Screens.
struct Frame {
    View view;
    const Screen* screen;
};

static const Screen* findScreen(const char* id) {
    int count;
    Screen* const* all = allScreens(count);
    for (int i = 0; i < count; i++) {
        if (strcmp(all[i]->info().id, id) == 0) return all[i];
    }
    return nullptr;
}

static void useSettings(const GaugeSettings& s) {
    settings = s;
    chosenCount = 0;
    for (const std::string& id : settings.screens) {
        const Screen* screen = findScreen(id.c_str());
        if (screen && chosenCount < MAX_SCREENS) chosen[chosenCount++] = screen;
    }
    rotation = Rotation();
    redrawNow = true;
}

static GaugeSettings loadSettings() {
    const std::vector<ScreenInfo> known = screenInfos();
    return SettingsStore::load(known.data(), (int)known.size());
}

// For the gauge's own page and for settings sent from the website. Changes
// nothing if flash can't be written.
static bool applySettings(const GaugeSettings& next) {
    if (!SettingsStore::save(next)) return false;
    if (next.station.id != settings.station.id) {
        // Dropped here, so the old station's tides are never drawn as the new one's.
        TideStore::useStation(next.station.id);
        tides = TideSeries();
        downloadPace.forgetFailures();
        tideTried = false;
        stationSavedThisBoot = true;
    }
    useSettings(next);
    return true;
}

static void useSecret(const std::string& secret) {
    linkSecret = secret;
    linkKey = deviceKey(secret);
    checkPace = CheckPace();  // asks for the new key at once
    redrawNow = true;
}

// Cuts off everyone who has the old link. Keeps using the old one if saving
// fails: a link that is gone after a restart would strand whoever scanned it.
// Only while Wi-Fi is on, because the chip's random numbers need the radio.
static bool makeNewLink() {
    uint8_t bytes[SECRET_BYTES];
    esp_fill_random(bytes, sizeof(bytes));
    const std::string secret = base64url(bytes, sizeof(bytes));
    if (!SettingsStore::saveSecret(secret)) return false;
    useSecret(secret);
    return true;
}

// Called once per power-up, so flash that can't be written isn't tried over and
// over. Without a link the QR code opens the gauge's own page.
static void loadOrMakeLink() {
    const std::string saved = SettingsStore::loadSecret();
    if (!saved.empty()) {
        useSecret(saved);
    } else if (!makeNewLink()) {
        Serial.println("Can't save a private link, trying again after a restart");
    }
}

static void forgetWifi();

static void startSettingsServer() {
    SettingsServer::Hooks hooks;
    hooks.current = []() { return settings; };
    hooks.apply = applySettings;
    hooks.tideStatus = []() { return tideStatus(tides, tideTried, time(nullptr)); };
    hooks.forget = forgetWifi;
    hooks.newLink = makeNewLink;
    // So that the station list doesn't have to wait for a check that starts now.
    hooks.pageSent = []() { checkPace.gaveWay(millis()); };
    SettingsServer::begin(hooks);
}

static void takeTides(int64_t now) {
    tides = TideStore::around(now);
    tidesTakenAt = now;
    redrawNow = true;
}

static void finishDownload(int64_t now) {
    TideFetcher::Result answer;
    if (!TideFetcher::take(answer)) return;
    if (isContact(answer.result)) sinceContact.restart(millis());

    // The station can change during a download. Then the answer is no use, and
    // says nothing about the new station.
    const bool wanted = answer.stationId == settings.station.id;
    if (!wanted) {
        downloadPace.ended(true, millis(), esp_random());
        return;
    }

    const bool ok = answer.result == ParseResult::Ok;
    const bool complete = ok && answer.data.complete();
    const WeekInfo* stored = findWeek(TideStore::weeks(), answer.week);  // only valid until save()
    const bool good = ok && goodForPace(stored, complete);
    if (ok && shouldReplace(stored, complete)) {
        // Can fail to reach flash, but then it is still kept in memory.
        TideStore::save(answer.data, now);
        takeTides(now);
    }
    const bool kept = goodAfterSave(TideStore::weeks(), answer.week, answer.data.fetchedAt);
    downloadPace.ended(good && kept, millis(), esp_random());
    tideTried = true;
    redrawNow = true;
}

// Safe to call again: does nothing once the task runs. Logs only changes.
static bool startFetcher() {
    static bool failed = false;
    const bool works = TideFetcher::begin();
    if (!works && !failed) Serial.println("No memory for tide downloads, trying again later");
    if (works && failed) Serial.println("Tide downloads can start now");
    failed = !works;
    return works;
}

static void startDownload(int64_t now) {
    if (!WifiSetup::online() || !clockSet(now) || !settings.hasStation()) return;
    if (TideFetcher::busy() || !downloadPace.ready(millis())) return;
    const int ahead = TideStore::weeksAhead();
    const uint32_t pick = downloadPace.pick(refreshDue(TideStore::weeks(), now, ahead));
    const int32_t week = nextWeek(TideStore::weeks(), now, ahead, pick);
    if (week == NO_WEEK) return;
    if (!startFetcher()) {
        downloadPace.ended(false, millis(), esp_random());
        return;
    }
    TideFetcher::start(settings.station, week, now);
}

static void finishCheck() {
    TideFetcher::CheckResult result;
    if (!TideFetcher::takeCheck(result)) return;
    if (result.code > 0) sinceContact.restart(millis());
    // The link can be replaced during a check. Then the answer is no use, and
    // checkPace is already waiting for one for the new key.
    if (result.key != linkKey) return;
    if (result.code == TideClient::CONNECTION_BUSY) {
        checkPace.gaveWay(millis());
        return;
    }

    CheckAnswer answer;
    if (result.code == 200) {
        const std::vector<ScreenInfo> known = screenInfos();
        answer = parseDeviceSettings(result.answer.data(), result.answer.size(), known.data(), (int)known.size(),
                                     settings);
    }
    const CheckOutcome outcome =
        actOnAnswer(answer, handledVersion, applySettings, SettingsStore::saveHandledVersion);
    checkPace.ended(isAnswered(outcome), millis(), esp_random());
    Serial.printf("Website settings: %d, %s\n", result.code, outcomeText(outcome));
}

// Before a tide download, which then waits for this one check. Only one of the
// two runs at a time.
static void startCheck() {
    if (!WifiSetup::online() || linkKey.empty() || TideFetcher::busy()) return;
    if (!checkPace.due(millis(), !settings.hasStation())) return;
    if (!startFetcher() || !TideFetcher::startCheck(linkKey)) checkPace.ended(false, millis(), esp_random());
}

// Some faults end only when the Wi-Fi radio starts afresh.
static void restartRadioIfCutOff() {
    const uint32_t ms = millis();
    sinceRadioStart.update(ms);
    // Without a station the gauge shows nothing that a restart could bring back,
    // and someone may be setting it up.
    if (WifiSetup::pairing() || !settings.hasStation()) {
        sinceContact.restart(ms);
        return;
    }
    sinceContact.update(ms);
    if (!radioRestartDue(sinceContact.ms(), sinceRadioStart.ms())) return;
    Serial.println("No answer from FlowEbb for a day, restarting the Wi-Fi radio");
    sinceRadioStart.restart(ms);
    WifiSetup::restartRadio();
}

static Frame chooseFrame(int64_t now) {
    const ScreenContext ctx = {now, tides, settings};
    bool ready[MAX_SCREENS];
    bool anyReady = false;
    for (int i = 0; i < chosenCount; i++) {
        ready[i] = chosen[i]->ready(ctx);
        anyReady = anyReady || ready[i];
    }

    ViewInputs in;
    in.pairing = WifiSetup::pairing();
    in.online = WifiSetup::online();
    in.everOnline = WifiSetup::everOnline();
    in.clockSet = clockSet(now);
    in.hasStation = settings.hasStation();
    in.stationSavedThisBoot = stationSavedThisBoot;
    in.anyScreenReady = anyReady;
    in.tideTried = tideTried;
    in.offlineMs = WifiSetup::offlineMs();
    in.sinceFirstOnlineMs = WifiSetup::sinceFirstOnlineMs();

    Frame frame = {chooseView(in), nullptr};
    if (frame.view == View::Screens) {
        int i = rotate(rotation, ready, chosenCount, millis(), settings.intervalSeconds * 1000u);
        frame.screen = chosen[i];  // never -1: this view means one is ready
    }
    return frame;
}

// The code opens the website, or the gauge's own page if there is no secret.
static void drawSettingsLink(const char* title, const std::string& shownSecret) {
    // Kept for a drop while the code is showing, when the address reads 0.0.0.0.
    static String ip;
    if (WifiSetup::online()) ip = WiFi.localIP().toString();
    const std::string own = ip.c_str();
    const bool linked = !shownSecret.empty();
    const std::string code = linked ? privateLink(shownSecret) : "http://" + own + "/";
    const std::string address = linked ? "or " + own : own;
    SystemScreens::settingsLink(canvas, title, code.c_str(), address.c_str(), WifiSetup::hostName());
}

static void draw(const Frame& frame, const ScreenContext& ctx, const char* shownPin,
                 const std::string& shownSecret) {
    switch (frame.view) {
        case View::Pairing:
            SystemScreens::pairing(canvas, WifiSetup::pairingName(), shownPin, WifiSetup::pairState());
            break;
        case View::Joining:
            SystemScreens::message(canvas, "Joining Wi-Fi", "", "");
            break;
        case View::CantJoin:
            SystemScreens::message(canvas, "Can't join Wi-Fi", "To set up again, unplug it", "within 10 s, 3 times");
            break;
        case View::ChooseStation:
            drawSettingsLink("Choose your station", shownSecret);
            break;
        case View::GettingTime:
            SystemScreens::message(canvas, "Getting the time", "", "");
            break;
        case View::NeedsInternet:
            SystemScreens::message(canvas, "Can't get the time", "Needs the internet", "Trying again");
            break;
        case View::SettingsReminder:
            drawSettingsLink("Settings", shownSecret);
            break;
        case View::Screens:
            frame.screen->draw(canvas, ctx);
            break;
        case View::LoadingTides:
            SystemScreens::message(canvas, "Getting tides", "", "");
            break;
        case View::NoTides:
            SystemScreens::message(canvas, "No tide data", "Trying again soon", "");
            break;
    }
}

// Sends the picture over serial so a computer can save it (tools/gauge_screenshot.py).
static void dumpCanvas() {
    if (!canvas.getBuffer()) return;
    Serial.print("\nFRAME\n");
    Serial.write((const uint8_t*)canvas.getBuffer(), SCREEN * SCREEN * 2);
    Serial.flush();
}

static void fillDemoTides(int64_t now) {
    const double period = 12.42 * 3600;
    const int32_t offset = settings.station.timeZoneOffset;
    demoTides = TideSeries();
    demoTides.fetchedAt = now;
    for (int64_t t = now - 13 * 3600; t <= now + 13 * 3600; t += 360) {
        demoTides.points.push_back({t, (float)(2.2 + 2.0 * sin(2 * PI * (double)(t - now) / period + 0.6)), offset});
    }
    const std::vector<TidePoint>& p = demoTides.points;
    for (size_t i = 1; i + 1 < p.size(); i++) {
        float a = p[i - 1].height, b = p[i].height, c = p[i + 1].height;
        if ((b > a && b >= c) || (b < a && b <= c)) demoTides.turns.push_back({p[i].time, b, b > a, offset});
    }
}

// Null goes back to the real screens.
static void setDemo(const Screen* screen) {
    demo = screen;
    demoStartedAt = millis();
    redrawNow = true;
}

// Returns true if a screenshot was asked for.
static bool readKeys() {
    bool shot = false;
    while (Serial.available()) {
        switch (Serial.read()) {
            case 's':
                shot = true;
                break;
            case 'w':
                WifiSetup::printScanCheck();
                break;
            case '0':
                setDemo(nullptr);
                break;
            case '1':
                setDemo(findScreen("tide"));
                break;
            case '2':
                setDemo(findScreen("moon"));
                break;
            default:
                break;
        }
    }
    return shot;
}

// For the settings page and BOOT, where someone is there and asked for it. Does
// not return.
static void forgetWifi() {
    // BOOT can be held during the first 10 seconds, before loop() clears this.
    SettingsStore::setShortRuns(0);
    SystemScreens::message(canvas, "Wi-Fi cleared", "Restarting", "for setup");
    canvas.pushSprite(0, 0);
    WifiSetup::forgetAndRestart();
}

// For three quick restarts, which flickering power can cause in an empty house,
// so the old network is kept. Does not return.
static void pairAgain() {
    SystemScreens::message(canvas, "Set up Wi-Fi", "or wait 15 minutes", "");
    canvas.pushSprite(0, 0);
    WifiSetup::pairAgainAndRestart();
}

static void checkForgetButton() {
    static bool held = false;
    static uint32_t pressedAt = 0;
    if (digitalRead(BOOT_BUTTON) == HIGH) {
        held = false;
        return;
    }
    if (!held) {
        held = true;
        pressedAt = millis();
    }
    if (millis() - pressedAt >= HOLD_TO_FORGET_MS) forgetWifi();
}

// For finding a slow memory leak or an unexpected restart after a long run.
static void logHealth() {
    static uint32_t loggedAt = 0;
    if (millis() - loggedAt < HEALTH_LOG_MS) return;
    loggedAt = millis();
    Serial.printf("Up %lu s, free heap %u, lowest free heap %u, %u weeks stored, %u h since contact\n",
                  (unsigned long)(esp_timer_get_time() / 1000000), (unsigned)ESP.getFreeHeap(),
                  (unsigned)ESP.getMinFreeHeap(), (unsigned)TideStore::weeks().size(),
                  (unsigned)(sinceContact.ms() / 3600000));
}

void setup() {
    Serial.begin(115200);
    Serial.println("\nFlowEbb tide gauge");

    // First, so that even a very short power-up counts. Saved before anything
    // can restart, so opening pairing never repeats.
    const BootDecision boot = onPowerUp(SettingsStore::shortRuns(), esp_reset_reason() == ESP_RST_POWERON);
    SettingsStore::setShortRuns(boot.shortRuns);

    pinMode(BOOT_BUTTON, INPUT_PULLUP);
    lcd.init();
    lcd.setBrightness(180);
    RtcClock::begin();
    canvas.setColorDepth(16);
    canvas.setPsram(true);
    if (!canvas.createSprite(SCREEN, SCREEN)) Serial.println("No memory for the screen buffer");
    if (boot.forgetWifi) pairAgain();
    SystemScreens::message(canvas, "FlowEbb", "Starting", "");
    canvas.pushSprite(0, 0);

    useSettings(loadSettings());
    handledVersion = SettingsStore::loadHandledVersion();
    // Before Wi-Fi, so that saved tides show without it. Slow on the very first
    // start, when it formats the flash.
    TideStore::begin(settings.station.id, time(nullptr));
    startFetcher();
    WifiSetup::begin();
}

void loop() {
    static bool shortRunOver = false, wasOnline = false, serving = false;
    static Frame shown = {View::Joining, nullptr};
    static uint32_t drawnAt = 0;

    if (!shortRunOver && millis() >= QUICK_RESTART_MS) {
        shortRunOver = true;
        SettingsStore::setShortRuns(0);
    }
    checkForgetButton();
    WifiSetup::loop();
    RtcClock::loop();

    // Started on each join rather than at boot: the time client waits longer
    // after each failure, up to minutes, and pairing can take that long.
    if (WifiSetup::online() && !wasOnline) configTime(0, 0, "pool.ntp.org");
    wasOnline = WifiSetup::online();

    if (WifiSetup::online() && !serving) {
        serving = true;
        loadOrMakeLink();
        startSettingsServer();
    }
    // Answering the phone can block for longer than a quick restart lasts. It
    // doesn't start until the count is cleared, or unplugging meanwhile would
    // count as a quick restart. The phone just waits.
    if (shortRunOver) SettingsServer::loop();
    restartRadioIfCutOff();
    logHealth();

    const bool shot = readKeys();
    if (demo && millis() - demoStartedAt >= DEMO_MS) setDemo(nullptr);
    const int64_t now = time(nullptr);
    if (showAgainDue(tidesTakenAt, now)) takeTides(now);
    // Not in the first 10 seconds, so that flickering power starts no requests.
    if (shortRunOver) {
        finishDownload(now);
        finishCheck();
        startCheck();
        startDownload(now);
    }

    Frame frame = chooseFrame(now);
    if (demo) {
        frame = {View::Screens, demo};
        // Also refilled when the clock is set and jumps away from the data.
        if (!coversNow(demoTides, now)) fillDemoTides(now);
    }
    const ScreenContext real = {now, tides, settings};
    const ScreenContext madeUp = {demo == findScreen("moon") ? DEMO_MOON_TIME : now, demoTides, settings};
    const ScreenContext& ctx = demo ? madeUp : real;

    const uint32_t redrawMs = frame.screen ? frame.screen->redrawMs() : REDRAW_MS;
    const bool changed = frame.view != shown.view || frame.screen != shown.screen;
    if (redrawNow || changed || millis() - drawnAt >= redrawMs) {
        redrawNow = false;
        shown = frame;
        drawnAt = millis();
        draw(frame, ctx, WifiSetup::pin(), linkSecret);
        canvas.pushSprite(0, 0);
    }
    if (shot) {
        // Drawn again because a screenshot must never carry the real PIN
        // or private link. Without a link it shows the page's address, as the LCD does.
        draw(frame, ctx, "00000000", linkSecret.empty() ? "" : DUMMY_SECRET);
        dumpCanvas();
    }
    delay(20);
}
