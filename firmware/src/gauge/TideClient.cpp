#include "TideClient.h"

#include <Arduino.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <esp_heap_caps.h>

#include "core/DeviceSettings.h"
#include "core/SettingsApi.h"

namespace {

const char* API_URL = "https://api.flowebb.com/graphql";
const unsigned long HANDSHAKE_S = 10;
// How long an answer may stay silent. Tides the API has not cached can take 25 s,
// and it gives up itself after 29. The station list has loop() and the phone waiting.
const uint16_t TIDES_QUIET_MS = 30000;
const uint16_t STATIONS_QUIET_MS = 10000;
const uint16_t SETTINGS_QUIET_MS = 10000;
const int64_t EXTRA_S = 2 * 3600;
// How long to wait for another call to finish. The phone can take a minute to
// read the station list, after about 25 s to connect and get an answer.
const uint32_t TIDES_WAIT_MS = 90000;
// Shorter, because loop() stands still meanwhile. A slow tide download can
// outlast it; the settings page then offers to try again.
const uint32_t STATIONS_WAIT_MS = 15000;
const char* STATIONS_REQUEST =
    "{\"query\":\"{ stations(lat: 0, lon: 0, limit: 5000) { id name state latitude timeZoneOffset } }\"}";

// Only one secure connection at a time: each takes a lot of internal memory.
// Made before any task starts, and can't fail because its memory is static.
StaticSemaphore_t connectionMemory;
const SemaphoreHandle_t connection = xSemaphoreCreateMutexStatic(&connectionMemory);

// Holds the connection lock, if it got it, until destroyed.
class ConnectionLock {
    const bool held;

public:
    explicit ConnectionLock(uint32_t waitMs) : held(xSemaphoreTake(connection, pdMS_TO_TICKS(waitMs)) == pdTRUE) {}
    ~ConnectionLock() {
        if (held) xSemaphoreGive(connection);
    }
    ConnectionLock(const ConnectionLock&) = delete;
    ConnectionLock& operator=(const ConnectionLock&) = delete;
    bool ok() const { return held; }
};

// HTTPClient waits for the rest of an answer for as long as the connection looks
// open, and it still looks open after Wi-Fi drops. This one reports itself
// closed after limitMs without data, so the caller can't hang.
class QuietLimitClient : public WiFiClientSecure {
    const uint16_t limitMs;
    bool quiet = false;
    uint32_t quietSince = 0;

public:
    explicit QuietLimitClient(uint16_t limitMs) : limitMs(limitMs) {}

    uint16_t limit() const { return limitMs; }

    int available() override {
        int n = WiFiClientSecure::available();
        if (n > 0) quiet = false;
        return n;
    }

    uint8_t connected() override {
        if (!WiFiClientSecure::connected()) return 0;
        if (available() > 0) return 1;
        if (!quiet) {
            quiet = true;
            quietSince = millis();
        }
        return millis() - quietSince < limitMs;
    }
};

// The parsed tides take more memory than a week's answer (up to
// about 160 KB), so they go in PSRAM.
class PsramAllocator : public ArduinoJson::Allocator {
public:
    void* allocate(size_t size) override { return heap_caps_malloc(size, MALLOC_CAP_SPIRAM); }
    void deallocate(void* p) override { heap_caps_free(p); }
    void* reallocate(void* p, size_t size) override { return heap_caps_realloc(p, size, MALLOC_CAP_SPIRAM); }
};

// What HTTPClient writes an answer to when it isn't kept whole, or is limited.
class BlockForwarder : public Stream {
    std::function<bool(const uint8_t*, size_t)> forward;
    std::function<void()> onStart;
    bool started = false, stopped = false;

public:
    BlockForwarder(std::function<bool(const uint8_t*, size_t)> forward, std::function<void()> onStart)
        : forward(forward), onStart(onStart) {}

    size_t write(const uint8_t* data, size_t len) override {
        // HTTPClient tries a failed block again; by then part of it is passed on.
        if (stopped || len == 0) return 0;
        if (!started) {
            if (isApiError((const char*)data, len)) {
                stopped = true;
                return 0;
            }
            started = true;
            onStart();
        }
        stopped = !forward(data, len);
        return stopped ? 0 : len;
    }
    size_t write(uint8_t c) override { return write(&c, 1); }

    int available() override { return 0; }
    int read() override { return -1; }
    int peek() override { return -1; }
};

// The HTTP status, or a negative HTTPClient error.
int post(QuietLimitClient& client, HTTPClient& http, const char* body, size_t len) {
    // Same as the LED device. The data is public, and the key in a check for
    // settings can only read them (core/DeviceKey.h).
    client.setInsecure();
    client.setHandshakeTimeout(HANDSHAKE_S);  // the default is 2 minutes
    http.setReuse(false);
    http.setTimeout(client.limit());
    if (!http.begin(client, API_URL)) return HTTPC_ERROR_CONNECTION_REFUSED;
    http.addHeader("Content-Type", "application/json");
    return http.POST((uint8_t*)body, len);
}

// Secure connections use the most stack. This prints the calling task's: its
// size is set in main.cpp for loop(), and in TideFetcher.cpp for the others.
void printMemory() {
    Serial.printf("Free heap %u, least free stack %u\n", (unsigned)ESP.getFreeHeap(),
                  (unsigned)uxTaskGetStackHighWaterMark(nullptr));
}

// The HTTP status, or 0 or less if there was no answer. The connection is closed
// and its memory free again by the time this returns.
int download(const std::string& body, String& answer) {
    ConnectionLock lock(TIDES_WAIT_MS);  // first, so it is released last
    if (!lock.ok()) return 0;
    QuietLimitClient client(TIDES_QUIET_MS);  // before http, which uses it until destroyed
    HTTPClient http;
    const int code = post(client, http, body.c_str(), body.size());
    if (code == HTTP_CODE_OK) answer = http.getString();
    return code;
}

// The same for a check for settings, except that it never waits for the
// connection, and stops reading an answer that is too long.
int downloadSettings(const std::string& key, std::string& answer) {
    ConnectionLock lock(0);
    if (!lock.ok()) return TideClient::CONNECTION_BUSY;
    const std::string body = deviceSettingsRequestBody(key);
    QuietLimitClient client(SETTINGS_QUIET_MS);
    HTTPClient http;
    const int code = post(client, http, body.c_str(), body.size());
    if (code != HTTP_CODE_OK) return code;
    BlockForwarder out(
        [&answer](const uint8_t* data, size_t len) {
            if (len > DEVICE_ANSWER_MAX - answer.size()) return false;
            answer.append((const char*)data, len);
            return true;
        },
        []() {});
    if (http.writeToStream(&out) < 0) answer.clear();
    return code;
}

}  // namespace

namespace TideClient {

ParseResult fetchWeek(const Station& station, int32_t week, int64_t now, TideWeek& out) {
    // The station's offset can be an hour off if the clocks change before or in
    // that week. The extra time covers it.
    const int64_t start = week * WEEK_S;
    const std::string body =
        tidesRequestBody(station.id, start - EXTRA_S, start + WEEK_S + EXTRA_S, station.timeZoneOffset);
    String answer;
    const int code = download(body, answer);
    if (code != HTTP_CODE_OK) {
        Serial.printf("Tide request failed: %d\n", code);
        return code > 0 ? ParseResult::ApiError : ParseResult::NoAnswer;
    }

    PsramAllocator psram;
    TideSeries series;
    ParseResult result = parseTides(answer.c_str(), answer.length(), station.id, now, series, &psram);
    if (result == ParseResult::Ok && !weekFromSeries(series, week, out)) result = ParseResult::NoData;
    Serial.printf("Tides for week %d: result %d, %u bytes, %u points, %u highs/lows\n", (int)week, (int)result,
                  (unsigned)answer.length(), (unsigned)series.points.size(), (unsigned)series.turns.size());
    printMemory();
    return result;
}

bool streamStations(std::function<bool(const uint8_t*, size_t)> write, std::function<void()> onStart) {
    ConnectionLock lock(STATIONS_WAIT_MS);  // first, so it is released last
    if (!lock.ok()) {
        Serial.println("Station list: another request is still running");
        return false;
    }
    QuietLimitClient client(STATIONS_QUIET_MS);
    HTTPClient http;
    const int code = post(client, http, STATIONS_REQUEST, strlen(STATIONS_REQUEST));
    if (code != HTTP_CODE_OK) {
        Serial.printf("Station list request failed: %d\n", code);
        return false;
    }
    BlockForwarder out(write, onStart);
    const int sent = http.writeToStream(&out);  // negative if cut short at either end
    Serial.printf("Station list: %d\n", sent);
    printMemory();
    // The sizes differ if the answer was cut short, or came without a size to check.
    return sent > 0 && sent == http.getSize();
}

int fetchDeviceSettings(const std::string& key, std::string& answer) {
    answer.clear();
    const int code = downloadSettings(key, answer);
    if (code != CONNECTION_BUSY) printMemory();
    return code;
}

}  // namespace TideClient
