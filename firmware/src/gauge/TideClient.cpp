#include "TideClient.h"

#include <Arduino.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <esp_heap_caps.h>

#include "core/SettingsApi.h"

namespace {

const char* API_URL = "https://api.flowebb.com/graphql";
const uint16_t TIMEOUT_MS = 10000;
const char* STATIONS_REQUEST =
    "{\"query\":\"{ stations(lat: 0, lon: 0, limit: 5000) { id name state latitude timeZoneOffset } }\"}";

// HTTPClient waits for the rest of an answer for as long as the connection looks
// open, and it still looks open after Wi-Fi drops. This one reports itself
// closed after TIMEOUT_MS without data, so loop() can't hang.
class QuietLimitClient : public WiFiClientSecure {
    bool quiet = false;
    uint32_t quietSince = 0;

public:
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
        return millis() - quietSince < TIMEOUT_MS;
    }
};

// The parsed tides take more memory than the 57 KB answer, so they go in PSRAM.
class PsramAllocator : public ArduinoJson::Allocator {
public:
    void* allocate(size_t size) override { return heap_caps_malloc(size, MALLOC_CAP_SPIRAM); }
    void deallocate(void* p) override { heap_caps_free(p); }
    void* reallocate(void* p, size_t size) override { return heap_caps_realloc(p, size, MALLOC_CAP_SPIRAM); }
};

// What HTTPClient writes the station list to.
class BlockForwarder : public Stream {
    std::function<bool(const uint8_t*, size_t)> forward;
    std::function<void()> onStart;
    bool started = false, stopped = false;

public:
    BlockForwarder(std::function<bool(const uint8_t*, size_t)> forward, std::function<void()> onStart)
        : forward(forward), onStart(onStart) {}

    size_t write(const uint8_t* data, size_t len) override {
        // HTTPClient tries a failed block again; by then the phone has part of it.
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
int post(WiFiClientSecure& client, HTTPClient& http, const char* body, size_t len) {
    client.setInsecure();  // public data; same as the LED device
    client.setHandshakeTimeout(TIMEOUT_MS / 1000);  // the default is 2 minutes
    http.setReuse(false);
    http.setTimeout(TIMEOUT_MS);
    if (!http.begin(client, API_URL)) return HTTPC_ERROR_CONNECTION_REFUSED;
    http.addHeader("Content-Type", "application/json");
    return http.POST((uint8_t*)body, len);
}

// Secure connections use the most of loop()'s stack (its size is set in main.cpp).
void printMemory() {
    Serial.printf("Free heap %u, least free stack %u\n", (unsigned)ESP.getFreeHeap(),
                  (unsigned)uxTaskGetStackHighWaterMark(nullptr));
}

}  // namespace

namespace TideClient {

ParseResult fetch(const Station& station, int64_t now, int32_t offset, TideSeries& out) {
    const std::string body = tidesRequestBody(station.id, now, offset);
    QuietLimitClient client;  // before http, which uses it until destroyed
    HTTPClient http;
    const int code = post(client, http, body.c_str(), body.size());
    if (code != HTTP_CODE_OK) {
        Serial.printf("Tide request failed: %d\n", code);
        return ParseResult::ApiError;
    }
    const String answer = http.getString();
    http.end();

    PsramAllocator psram;
    const ParseResult result = parseTides(answer.c_str(), answer.length(), station.id, now, out, &psram);
    Serial.printf("Tides: result %d, %u bytes, %u points, %u highs/lows\n", (int)result,
                  (unsigned)answer.length(), (unsigned)out.points.size(), (unsigned)out.turns.size());
    printMemory();
    return result;
}

bool streamStations(std::function<bool(const uint8_t*, size_t)> write, std::function<void()> onStart) {
    QuietLimitClient client;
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

}  // namespace TideClient
