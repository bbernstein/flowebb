#include "SettingsStore.h"

#include <Preferences.h>

#include "core/DeviceKey.h"

namespace {
const char* NS = "gauge";
const char* KEY_SETTINGS = "settings";
const char* KEY_RUNS = "runs";
const char* KEY_OLD_WIFI = "oldWifi";
const char* KEY_LINK = "link";
const char* KEY_LINK_VERSION = "linkVer";

std::string loadText(const char* key) {
    Preferences p;
    if (!p.begin(NS, true)) return "";
    // Checked first, because reading a missing key logs an error.
    const String text = p.isKey(key) ? p.getString(key, "") : String();
    p.end();
    return text.c_str();
}

bool saveText(const char* key, const std::string& text) {
    Preferences p;
    if (!p.begin(NS, false)) return false;
    // putString returns the bytes written, 0 on failure.
    const size_t written = p.putString(key, text.c_str());
    p.end();
    return written == text.size();
}
}  // namespace

namespace SettingsStore {

GaugeSettings load(const ScreenInfo* known, int knownCount) {
    GaugeSettings s;
    Preferences p;
    if (!p.begin(NS, true)) return s;
    String json = p.getString(KEY_SETTINGS, "");
    p.end();
    if (json.length() == 0) return s;
    GaugeSettings parsed;
    if (!parseSettings(json.c_str(), json.length(), known, knownCount, parsed).empty()) return s;
    return parsed;
}

bool save(const GaugeSettings& s) {
    std::string json = settingsJson(s);
    Preferences p;
    if (!p.begin(NS, false)) return false;
    // putString returns the bytes written, 0 on failure.
    size_t written = p.putString(KEY_SETTINGS, json.c_str());
    p.end();
    return written == json.size();
}

int shortRuns() {
    Preferences p;
    if (!p.begin(NS, true)) return 0;
    int n = p.getInt(KEY_RUNS, 0);
    p.end();
    return n;
}

void setShortRuns(int n) {
    Preferences p;
    if (!p.begin(NS, false)) return;
    p.putInt(KEY_RUNS, n);
    p.end();
}

size_t loadOldWifi(void* out, size_t size) {
    Preferences p;
    if (!p.begin(NS, true)) return 0;
    // Checked first, because reading a missing key logs an error.
    size_t length = p.isKey(KEY_OLD_WIFI) ? p.getBytes(KEY_OLD_WIFI, out, size) : 0;
    p.end();
    return length;
}

bool saveOldWifi(const void* data, size_t size) {
    Preferences p;
    if (!p.begin(NS, false)) return false;
    size_t written = p.putBytes(KEY_OLD_WIFI, data, size);
    p.end();
    return written == size;
}

bool deleteOldWifi() {
    Preferences p;
    if (!p.begin(NS, false)) return false;
    bool gone = !p.isKey(KEY_OLD_WIFI) || p.remove(KEY_OLD_WIFI);
    p.end();
    return gone;
}

std::string loadSecret() {
    const std::string secret = loadText(KEY_LINK);
    return validSecret(secret) ? secret : "";
}

bool saveSecret(const std::string& secret) { return saveText(KEY_LINK, secret); }

std::string loadHandledVersion() { return loadText(KEY_LINK_VERSION); }

bool saveHandledVersion(const std::string& version) { return saveText(KEY_LINK_VERSION, version); }

}  // namespace SettingsStore
