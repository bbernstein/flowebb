#include "SettingsApi.h"

#include <ArduinoJson.h>

#include <cstring>

TideStatus tideStatus(const TideSeries& tides, bool tried, int64_t now) {
    if (coversNow(tides, now)) return TideStatus::Ok;
    return tried ? TideStatus::None : TideStatus::Loading;
}

std::string settingsReply(const GaugeSettings& settings, const ScreenInfo* available, int availableCount,
                          TideStatus status) {
    JsonDocument extra;
    JsonArray list = extra["availableScreens"].to<JsonArray>();
    for (int i = 0; i < availableCount; i++) {
        JsonObject screen = list.add<JsonObject>();
        screen["id"] = available[i].id;
        screen["name"] = available[i].name;
    }
    extra["tideStatus"] = status == TideStatus::Ok ? "ok" : status == TideStatus::None ? "none" : "loading";
    std::string tail;
    serializeJson(extra, tail);

    // Both are JSON objects: "{a}" and "{b}" become "{a,b}".
    std::string out = settingsJson(settings);
    out[out.size() - 1] = ',';
    out.append(tail, 1, std::string::npos);
    return out;
}

std::string errorReply(const std::string& reason) {
    JsonDocument doc;
    doc["error"] = reason;
    std::string out;
    serializeJson(doc, out);
    return out;
}

bool isApiError(const char* start, size_t len) {
    const char prefix[] = "{\"errors\"";
    const size_t n = sizeof(prefix) - 1;
    return len >= n && memcmp(start, prefix, n) == 0;
}
