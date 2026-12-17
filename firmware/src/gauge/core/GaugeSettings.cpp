#include "GaugeSettings.h"

#include <ArduinoJson.h>

#include <cmath>
#include <cstring>

namespace {

const size_t MAX_ID = 12;
const size_t MAX_NAME = 80;
const size_t MAX_STATE = 20;
const double MAX_LATITUDE = 90;
const int32_t MAX_OFFSET = 50400;  // 14 hours, the widest real zone

bool alnum(char c) {
    return (c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z');
}

bool knownScreen(const char* id, const ScreenInfo* known, int knownCount) {
    for (int i = 0; i < knownCount; i++)
        if (strcmp(known[i].id, id) == 0) return true;
    return false;
}

bool validInterval(int v) { return v == 10 || v == 30 || v == 60 || v == 300; }

}  // namespace

std::string parseSettings(const char* json, size_t len, const ScreenInfo* known, int knownCount,
                          GaugeSettings& out) {
    JsonDocument doc;
    if (!json || deserializeJson(doc, json, len)) return "Settings are not valid JSON";
    if (!doc.is<JsonObject>()) return "Settings are not valid JSON";

    JsonVariantConst st = doc["station"];
    if (!st.is<JsonObjectConst>()) return "Station is missing";

    JsonVariantConst idV = st["id"];
    if (!idV.is<const char*>()) return "Station ID is missing";
    std::string id = idV.as<const char*>();
    if (id.empty()) return "Station ID is empty";
    if (id.size() > MAX_ID) return "Station ID is too long";
    for (size_t i = 0; i < id.size(); i++)
        if (!alnum(id[i])) return "Station ID must be letters and digits";

    JsonVariantConst nameV = st["name"];
    if (!nameV.is<const char*>()) return "Station name is missing";
    std::string name = nameV.as<const char*>();
    if (name.empty()) return "Station name is empty";
    if (name.size() > MAX_NAME) return "Station name is too long";

    JsonVariantConst stateV = st["state"];
    if (!stateV.is<const char*>()) return "Station state is missing";
    std::string state = stateV.as<const char*>();
    if (state.size() > MAX_STATE) return "Station state is too long";

    JsonVariantConst latV = st["latitude"];
    if (!latV.is<double>()) return "Latitude is not a number";
    double lat = latV.as<double>();
    if (!std::isfinite(lat) || lat < -MAX_LATITUDE || lat > MAX_LATITUDE)
        return "Latitude is out of range";

    JsonVariantConst offV = st["timeZoneOffset"];
    if (!offV.is<int32_t>()) return "Time zone offset is not a whole number";
    int32_t offset = offV.as<int32_t>();
    if (offset < -MAX_OFFSET || offset > MAX_OFFSET) return "Time zone offset is out of range";

    JsonVariantConst scV = doc["screens"];
    if (!scV.is<JsonArrayConst>()) return "Screens are missing";
    std::vector<std::string> screens;
    for (JsonVariantConst s : scV.as<JsonArrayConst>()) {
        if (!s.is<const char*>()) return "A screen name is not text";
        std::string sid = s.as<const char*>();
        if (!knownScreen(sid.c_str(), known, knownCount)) return "Unknown screen";
        for (size_t i = 0; i < screens.size(); i++)
            if (screens[i] == sid) return "A screen is listed twice";
        screens.push_back(sid);
    }
    if (screens.empty()) return "Pick at least one screen";

    JsonVariantConst ivV = doc["intervalSeconds"];
    if (!ivV.is<int>()) return "Interval is not a whole number";
    if (!validInterval(ivV.as<int>())) return "Interval must be 10, 30, 60 or 300 seconds";

    GaugeSettings s;
    s.station.id = id;
    s.station.name = name;
    s.station.state = state;
    s.station.latitude = (float)lat;
    s.station.timeZoneOffset = offset;
    s.screens = screens;
    s.intervalSeconds = ivV.as<int>();
    out = s;
    return "";
}

std::string settingsJson(const GaugeSettings& s) {
    JsonDocument doc;
    JsonObject st = doc["station"].to<JsonObject>();
    st["id"] = s.station.id;
    st["name"] = s.station.name;
    st["state"] = s.station.state;
    st["latitude"] = s.station.latitude;
    st["timeZoneOffset"] = s.station.timeZoneOffset;
    JsonArray sc = doc["screens"].to<JsonArray>();
    for (size_t i = 0; i < s.screens.size(); i++) sc.add(s.screens[i]);
    doc["intervalSeconds"] = s.intervalSeconds;
    std::string out;
    serializeJson(doc, out);
    return out;
}
