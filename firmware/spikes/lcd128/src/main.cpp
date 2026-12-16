// THROWAWAY SPIKE. Pair over Bluetooth, join Wi-Fi, draw the tide from 12 hours
// ago to 12 hours ahead on the round LCD. See README.md.
#include <Arduino.h>
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <WiFiProv.h>
#include <esp_wifi.h>
#include <time.h>

#include "Board.h"
#include "ChartMath.h"

static const char* const API_URL = "https://api.flowebb.com/graphql";
// Same station as firmware/src/config/config.h. The API reads request times as
// station-local, so the zone must match the station.
static const char* const STATION_ID = "8447525";
static const char* const STATION_TZ = "EST5EDT,M3.2.0,M11.1.0";

static const int BOOT_BUTTON = 0;
static const uint32_t HOLD_TO_RESET_MS = 3000;
static const uint32_t REFRESH_MS = 30 * 60 * 1000;
static const uint32_t RETRY_MS = 30 * 1000;
static const int64_t FETCH_HALF_WINDOW_S = 13 * 3600;  // an hour spare each side

static const int CHART_TOP = 88, CHART_BOTTOM = 160;
static const uint32_t C_BG = 0x06121Fu, C_PAST = 0x12405Au, C_AHEAD = 0x1C7FA6u, C_LINE = 0x8FE3FFu,
                      C_TEXT = 0xFFFFFFu, C_DIM = 0x93A9B8u, C_NOW = 0xFFC247u;

static Board lcd;
static LGFX_Sprite canvas(&lcd);

static const int MAX_POINTS = 400, MAX_TURNS = 16;
static TidePoint points[MAX_POINTS];
static TideTurn turns[MAX_TURNS];
static int numPoints = 0, numTurns = 0;

static char deviceName[16];
static char pin[9];

// Written by the Wi-Fi event task, read by loop().
static volatile bool setupActive = false, gotCredentials = false, badCredentials = false;

enum class Screen { Setup, Connecting, Chart };

// ---------- drawing ----------

static void text(const char* s, int x, int y, const lgfx::IFont* font, uint32_t color) {
    canvas.setFont(font);
    canvas.setTextDatum(textdatum_t::middle_center);
    canvas.setTextColor(canvas.color888(color >> 16, color >> 8 & 0xFF, color & 0xFF));
    canvas.drawString(s, x, y);
}

static uint16_t rgb(uint32_t c) { return lgfx::color565(c >> 16, c >> 8 & 0xFF, c & 0xFF); }

static void drawMessage(const char* title, const char* line1, const char* line2) {
    canvas.fillScreen(rgb(C_BG));
    text(title, CENTER, 96, &fonts::FreeSansBold12pt7b, C_TEXT);
    text(line1, CENTER, 130, &fonts::FreeSans9pt7b, C_DIM);
    text(line2, CENTER, 154, &fonts::FreeSans9pt7b, C_DIM);
}

static void drawSetup(const char* shownPin, const char* status) {
    char qr[120];
    snprintf(qr, sizeof(qr), "{\"ver\":\"v1\",\"name\":\"%s\",\"pop\":\"%s\",\"transport\":\"ble\"}",
             deviceName, shownPin);
    canvas.fillScreen(rgb(C_BG));
    text(status, CENTER, 24, &fonts::FreeSans9pt7b, C_TEXT);
    canvas.fillRect(50, 40, 140, 140, TFT_WHITE);
    canvas.qrcode(qr, 56, 46, 128, 5);
    text(deviceName, CENTER, 193, &fonts::FreeSans9pt7b, C_DIM);
    text(shownPin, CENTER, 215, &fonts::FreeSansBold12pt7b, C_NOW);
}

static void clockText(int64_t t, char* out, size_t size) {
    time_t tt = (time_t)t;
    struct tm tm;
    localtime_r(&tt, &tm);
    int h = tm.tm_hour % 12;
    snprintf(out, size, "%d:%02d%s", h ? h : 12, tm.tm_min, tm.tm_hour < 12 ? "am" : "pm");
}

static void drawChart(int64_t now, bool stale) {
    canvas.fillScreen(rgb(C_BG));

    float lo = INFINITY, hi = -INFINITY;
    for (int x = 0; x < SCREEN; x++) {
        float h = heightAt(points, numPoints, timeForX(x, now));
        if (!std::isnan(h)) {
            lo = min(lo, h);
            hi = max(hi, h);
        }
    }

    int lastY = -1;
    for (int x = 0; x < SCREEN; x++) {
        float h = heightAt(points, numPoints, timeForX(x, now));
        if (std::isnan(h)) {
            lastY = -1;
            continue;
        }
        int y = yForHeight(h, lo, hi, CHART_TOP, CHART_BOTTOM);
        int floorY = min(CENTER + visibleHalfHeight(x), CHART_BOTTOM + 14);
        if (floorY > y) canvas.drawFastVLine(x, y, floorY - y, rgb(x < CENTER ? C_PAST : C_AHEAD));
        if (lastY >= 0) {
            canvas.drawLine(x - 1, lastY, x, y, rgb(C_LINE));
            canvas.drawLine(x - 1, lastY + 1, x, y + 1, rgb(C_LINE));
        }
        lastY = y;
    }

    char buf[32], when[12];
    for (int i = 0; i < numTurns; i++) {
        int x = xForTime(turns[i].time, now);
        if (x < 26 || x > SCREEN - 26) continue;  // the glass curves away here
        int y = yForHeight(turns[i].height, lo, hi, CHART_TOP, CHART_BOTTOM);
        canvas.fillCircle(x, y, 3, rgb(C_TEXT));
        if (abs(x - CENTER) < 24) continue;  // leave room for the now marker
        clockText(turns[i].time, when, sizeof(when));
        text(when, x, turns[i].high ? y - 11 : y + 11, &fonts::Font2, C_TEXT);
    }

    float level = heightAt(points, numPoints, now);
    int nowY = yForHeight(level, lo, hi, CHART_TOP, CHART_BOTTOM);
    canvas.drawFastVLine(CENTER, CHART_TOP - 8, CHART_BOTTOM + 22 - CHART_TOP, rgb(C_NOW));
    canvas.fillCircle(CENTER, nowY, 6, rgb(C_BG));
    canvas.fillCircle(CENTER, nowY, 5, rgb(C_NOW));

    bool rising = isRising(points, numPoints, turns, numTurns, now);
    clockText(now, when, sizeof(when));
    text(when, CENTER, 22, &fonts::FreeSans9pt7b, stale ? C_NOW : C_DIM);
    snprintf(buf, sizeof(buf), "%.1f ft", level);
    text(buf, CENTER - 8, 52, &fonts::FreeSansBold18pt7b, C_TEXT);
    canvas.setFont(&fonts::FreeSansBold18pt7b);
    int ax = CENTER - 8 + canvas.textWidth(buf) / 2 + 14;
    if (rising) {
        canvas.fillTriangle(ax - 8, 59, ax + 8, 59, ax, 44, rgb(C_LINE));
    } else {
        canvas.fillTriangle(ax - 8, 45, ax + 8, 45, ax, 60, rgb(C_LINE));
    }

    int next = nextTurn(turns, numTurns, now);
    if (next >= 0) {
        clockText(turns[next].time, when, sizeof(when));
        snprintf(buf, sizeof(buf), "%s %s", turns[next].high ? "High" : "Low", when);
        text(buf, CENTER, 192, &fonts::FreeSansBold9pt7b, C_TEXT);
        snprintf(buf, sizeof(buf), "%.1f ft", turns[next].height);
        text(buf, CENTER, 213, &fonts::FreeSans9pt7b, C_DIM);
    }
}

// Sends the picture over serial so a computer can save it (tools/screenshot.py).
static void dumpCanvas() {
    Serial.print("\nFRAME\n");
    Serial.write((const uint8_t*)canvas.getBuffer(), SCREEN * SCREEN * 2);
    Serial.flush();
}

static void fillDemo(int64_t now) {
    const double period = 12.42 * 3600;
    numPoints = numTurns = 0;
    for (int64_t t = now - FETCH_HALF_WINDOW_S; t <= now + FETCH_HALF_WINDOW_S; t += 360) {
        points[numPoints++] = {t, (float)(2.2 + 2.0 * sin(2 * PI * (double)(t - now) / period + 0.6))};
    }
    for (int i = 1; i < numPoints - 1 && numTurns < MAX_TURNS; i++) {
        float a = points[i - 1].height, b = points[i].height, c = points[i + 1].height;
        if ((b > a && b >= c) || (b < a && b <= c)) turns[numTurns++] = {points[i].time, b, b > a};
    }
}

// ---------- tide data ----------

static bool fetchTides(int64_t now) {
    char start[24], end[24];
    struct tm tm;
    time_t t = (time_t)(now - FETCH_HALF_WINDOW_S);
    localtime_r(&t, &tm);
    strftime(start, sizeof(start), "%Y-%m-%dT%H:%M:%S", &tm);
    t = (time_t)(now + FETCH_HALF_WINDOW_S);
    localtime_r(&t, &tm);
    strftime(end, sizeof(end), "%Y-%m-%dT%H:%M:%S", &tm);

    JsonDocument req;
    req["query"] =
        "query GetTides($id: ID!, $start: String!, $end: String!) {"
        " tides(stationId: $id, startDateTime: $start, endDateTime: $end) {"
        " predictions { timestamp height } extremes { type timestamp height } } }";
    req["variables"]["id"] = STATION_ID;
    req["variables"]["start"] = start;
    req["variables"]["end"] = end;
    String body;
    serializeJson(req, body);

    WiFiClientSecure client;
    client.setInsecure();  // public data; same as the current device firmware
    HTTPClient http;
    http.setTimeout(10000);
    if (!http.begin(client, API_URL)) return false;
    http.addHeader("Content-Type", "application/json");
    int code = http.POST(body);
    if (code != HTTP_CODE_OK) {
        Serial.printf("Tide request failed: %d\n", code);
        http.end();
        return false;
    }
    String payload = http.getString();
    http.end();

    JsonDocument doc;
    DeserializationError err = deserializeJson(doc, payload);
    if (err) {
        Serial.printf("Bad tide JSON (%u bytes): %s\n", payload.length(), err.c_str());
        return false;
    }
    JsonArray preds = doc["data"]["tides"]["predictions"];
    if (preds.size() < 2) {
        Serial.println("No predictions in the tide response");
        return false;
    }
    numPoints = numTurns = 0;
    for (JsonObject p : preds) {
        if (numPoints == MAX_POINTS) break;
        points[numPoints++] = {(int64_t)(p["timestamp"].as<double>() / 1000), p["height"].as<float>()};
    }
    for (JsonObject e : doc["data"]["tides"]["extremes"].as<JsonArray>()) {
        if (numTurns == MAX_TURNS) break;
        turns[numTurns++] = {(int64_t)(e["timestamp"].as<double>() / 1000), e["height"].as<float>(),
                             e["type"] == "HIGH"};
    }
    Serial.printf("Tides: %d points, %d highs/lows, covers window: %s, free heap %u\n", numPoints,
                  numTurns, coversWindow(points, numPoints, now) ? "yes" : "no", ESP.getFreeHeap());
    return true;
}

// Arduino's event task also reads every finished Wi-Fi scan, and reading empties
// the list. It often beat Bluetooth setup to it, so the phone app was told there
// were no networks. The linker (--wrap in platformio.ini) sends that call here
// instead. WiFi.scanNetworks() therefore does not work in this program.
extern "C" void __wrap__ZN13WiFiScanClass9_scanDoneEv() {}

// The setup manager's own scan calls, the same ones the phone app triggers.
extern "C" esp_err_t wifi_prov_mgr_wifi_scan_start(bool blocking, bool passive, uint8_t group_channels, uint32_t period_ms);
extern "C" bool wifi_prov_mgr_wifi_scan_finished(void);
extern "C" uint16_t wifi_prov_mgr_wifi_scan_result_count(void);

// ---------- setup and loop ----------

static void onWiFiEvent(arduino_event_t* event) {
    switch (event->event_id) {
        case ARDUINO_EVENT_PROV_START:
            setupActive = true;
            Serial.println("Bluetooth setup started");
            break;
        case ARDUINO_EVENT_PROV_CRED_RECV:
            gotCredentials = true;
            badCredentials = false;
            Serial.println("Wi-Fi details received");
            break;
        case ARDUINO_EVENT_PROV_CRED_FAIL:
            badCredentials = true;
            gotCredentials = false;
            wifi_prov_mgr_reset_sm_state_on_failure();  // let the app try again
            Serial.println("Wi-Fi details rejected");
            break;
        case ARDUINO_EVENT_PROV_END:
            setupActive = false;
            Serial.println("Bluetooth setup finished");
            break;
        case ARDUINO_EVENT_WIFI_STA_GOT_IP:
            Serial.println("Wi-Fi connected");
            break;
        default:
            break;
    }
}

static void checkResetButton() {
    static uint32_t pressedAt = 0;
    if (digitalRead(BOOT_BUTTON) == HIGH) {
        pressedAt = 0;
        return;
    }
    if (!pressedAt) pressedAt = millis();
    if (millis() - pressedAt < HOLD_TO_RESET_MS) return;
    drawMessage("Wi-Fi cleared", "Restarting", "for setup");
    canvas.pushSprite(0, 0);
    esp_wifi_restore();
    delay(1000);
    ESP.restart();
}

void setup() {
    Serial.begin(115200);
    Serial.println("\nFlowEbb LCD spike");
    pinMode(BOOT_BUTTON, INPUT_PULLUP);

    lcd.init();
    lcd.setBrightness(180);
    canvas.setColorDepth(16);
    canvas.setPsram(true);
    if (!canvas.createSprite(SCREEN, SCREEN)) Serial.println("No memory for the screen buffer");
    Serial.printf("PSRAM: %u bytes\n", ESP.getPsramSize());
    drawMessage("FlowEbb", "Starting", "");
    canvas.pushSprite(0, 0);

    uint8_t mac[6];
    esp_read_mac(mac, ESP_MAC_WIFI_STA);
    snprintf(deviceName, sizeof(deviceName), "PROV_%02X%02X%02X", mac[3], mac[4], mac[5]);

    WiFi.onEvent(onWiFiEvent);
    WiFi.mode(WIFI_STA);  // radio on first, so the PIN comes from real entropy
    // New PIN every boot. It is shown on the screen and never logged.
    snprintf(pin, sizeof(pin), "%08u", (unsigned)(esp_random() % 100000000u));
    WiFiProv.beginProvision(WIFI_PROV_SCHEME_BLE, WIFI_PROV_SCHEME_HANDLER_FREE_BTDM,
                            WIFI_PROV_SECURITY_1, pin, deviceName);
    configTzTime(STATION_TZ, "pool.ntp.org");
}

void loop() {
    static uint32_t lastDraw = 0, lastTry = 0, lastSuccess = 0;
    static bool tried = false, lastFetchOk = false, demo = false;

    checkResetButton();

    int64_t now = time(nullptr);
    bool clockSet = now > 1700000000;
    bool online = WiFi.status() == WL_CONNECTED;

    if (online && clockSet && !setupActive) {
        bool due = !tried || millis() - lastTry > (lastFetchOk ? REFRESH_MS : RETRY_MS);
        if (due) {
            tried = true;
            lastFetchOk = fetchTides(now);
            lastTry = millis();
            if (lastFetchOk) {
                lastSuccess = millis();
                demo = false;
            }
            lastDraw = 0;
        }
    }

    bool shot = false;
    while (Serial.available()) {
        char c = Serial.read();
        if (c == 'w' && setupActive) {  // what would the phone app's scan find?
            esp_err_t e = wifi_prov_mgr_wifi_scan_start(true, false, 5, 120);
            delay(500);
            Serial.printf("setup scan: err %d, finished %d, setup sees %u\n", e,
                          wifi_prov_mgr_wifi_scan_finished(), wifi_prov_mgr_wifi_scan_result_count());
        }
        if (c == 's') shot = true;             // send a screenshot
        if (c == 'd') {                        // made-up curve, to check the layout
            demo = !demo;
            if (demo) fillDemo(now);
            else numPoints = numTurns = 0, tried = false;
            lastDraw = 0;
        }
    }

    if (shot || !lastDraw || millis() - lastDraw > 1000) {
        lastDraw = millis();
        Screen screen = demo || (!setupActive && numPoints) ? Screen::Chart
                        : setupActive                       ? Screen::Setup
                                                            : Screen::Connecting;
        if (screen == Screen::Chart) {
            drawChart(now, !demo && millis() - lastSuccess > 2 * REFRESH_MS);
        } else if (screen == Screen::Setup) {
            drawSetup(shot ? "00000000" : pin,  // a screenshot never carries the real PIN
                      gotCredentials   ? "Joining Wi-Fi"
                      : badCredentials ? "Wi-Fi failed"
                                       : "Scan to set up");
        } else if (!online) {
            drawMessage("Joining Wi-Fi", "Stuck? Hold BOOT", "3 s to set up again");
        } else if (!clockSet) {
            drawMessage("Online", "Getting the time", "");
        } else {
            drawMessage("Online", "Getting tides", tried ? "Retrying soon" : "");
        }
        if (shot) dumpCanvas();
        else canvas.pushSprite(0, 0);
    }
    delay(20);
}
