#pragma once
// What the owner chose on the phone: the station, which screens to rotate and
// how often. No Arduino includes, so it runs in the native tests.
#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

struct ScreenInfo {
    const char* id;    // short key stored in settings, e.g. "tide"
    const char* name;  // what the phone page shows
};

struct Station {
    std::string id, name, state;
    float latitude = 0;
    int32_t timeZoneOffset = 0;  // seconds from UTC
};

struct GaugeSettings {
    Station station;  // empty id = not chosen
    std::vector<std::string> screens{"tide", "moon"};
    int intervalSeconds = 30;
    bool hasStation() const { return !station.id.empty(); }
    bool southern() const { return station.latitude < 0; }
};

// Reads a whole settings object. Returns "" and fills `out`, or returns a
// short plain-English reason and leaves `out` untouched. The input comes from
// a phone, so every field is checked.
std::string parseSettings(const char* json, size_t len, const ScreenInfo* known, int knownCount,
                          GaugeSettings& out);

std::string settingsJson(const GaugeSettings&);  // what parseSettings reads
