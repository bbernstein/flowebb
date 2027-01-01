#include "DeviceSettings.h"

#include <ArduinoJson.h>

#include <cstring>

namespace {

const size_t MAX_VERSION = 64;  // the API's are 32 characters

// True even if the value is null, which operator[] can't tell from missing.
bool has(JsonObjectConst object, const char* key) {
    for (JsonPairConst pair : object) {
        if (strcmp(pair.key().c_str(), key) == 0) return true;
    }
    return false;
}

bool knownScreen(const char* id, const ScreenInfo* known, int knownCount) {
    for (int i = 0; i < knownCount; i++)
        if (strcmp(known[i].id, id) == 0) return true;
    return false;
}

// The answer as the settings object that parseSettings reads, without the
// screens this gauge doesn't have. Anything else wrong is left for it to refuse.
// "" if memory ran out: what was left out could pass for the owner's choice.
std::string asSettings(JsonObjectConst sent, const ScreenInfo* known, int knownCount, const GaugeSettings& current,
                       ArduinoJson::Allocator* alloc) {
    JsonDocument doc(alloc);
    doc["station"] = sent["station"];
    doc["intervalSeconds"] = sent["intervalSeconds"];
    JsonVariantConst screens = sent["screens"];
    if (screens.is<JsonArrayConst>()) {
        JsonArray kept = doc["screens"].to<JsonArray>();
        for (JsonVariantConst s : screens.as<JsonArrayConst>()) {
            if (!s.is<const char*>() || knownScreen(s.as<const char*>(), known, knownCount)) kept.add(s);
        }
        if (kept.size() == 0) {
            for (size_t i = 0; i < current.screens.size(); i++) kept.add(current.screens[i]);
        }
    }
    if (doc.overflowed()) return "";
    std::string out;
    serializeJson(doc, out);
    return out;
}

}  // namespace

std::string deviceSettingsRequestBody(const std::string& key) {
    // A variable, never part of the query text: the server keeps queries in memory.
    JsonDocument doc;
    doc["operationName"] = "GetDeviceSettings";
    doc["variables"]["key"] = key;
    doc["query"] =
        "query GetDeviceSettings($key: String!) { deviceSettings(key: $key) {"
        " version station { id name state latitude timeZoneOffset } screens intervalSeconds } }";
    std::string body;
    serializeJson(doc, body);
    return body;
}

CheckAnswer parseDeviceSettings(const char* json, size_t len, const ScreenInfo* known, int knownCount,
                                const GaugeSettings& current, ArduinoJson::Allocator* alloc) {
    CheckAnswer answer;
    // The length limit also limits the memory the parsed answer takes.
    if (!json || len > DEVICE_ANSWER_MAX) return answer;
    if (!alloc) alloc = ArduinoJson::detail::DefaultAllocator::instance();
    JsonDocument doc(alloc);
    if (deserializeJson(doc, json, len)) return answer;

    JsonObjectConst root = doc.as<JsonObjectConst>();
    if (has(root, "errors")) return answer;
    JsonObjectConst data = root["data"];
    if (!has(data, "deviceSettings")) return answer;
    JsonVariantConst sent = data["deviceSettings"];
    if (sent.isNull()) {
        answer.kind = CheckKind::Nothing;
        return answer;
    }

    // Without a version the gauge can't remember that it has seen these.
    JsonVariantConst version = sent["version"];
    if (!version.is<const char*>()) return answer;
    const char* text = version.as<const char*>();
    const size_t length = strlen(text);
    if (length == 0 || length > MAX_VERSION) return answer;
    const std::string settings = asSettings(sent, known, knownCount, current, alloc);
    if (settings.empty()) return answer;
    answer.version = text;
    const std::string problem = parseSettings(settings.data(), settings.size(), known, knownCount, answer.settings);
    answer.kind = problem.empty() ? CheckKind::Settings : CheckKind::Unusable;
    return answer;
}

CheckOutcome actOnAnswer(const CheckAnswer& answer, std::string& handled,
                         const std::function<bool(const GaugeSettings&)>& apply,
                         const std::function<bool(const std::string&)>& saveVersion) {
    if (answer.kind == CheckKind::Failed) return CheckOutcome::Failed;
    if (answer.kind == CheckKind::Nothing || answer.version == handled) return CheckOutcome::NothingNew;
    // Settings first: a power cut in between can then only repeat the same change.
    if (answer.kind == CheckKind::Settings && !apply(answer.settings)) return CheckOutcome::NotSaved;
    handled = answer.version;
    saveVersion(answer.version);
    return answer.kind == CheckKind::Settings ? CheckOutcome::Applied : CheckOutcome::CantUse;
}

bool isAnswered(CheckOutcome outcome) { return outcome != CheckOutcome::Failed && outcome != CheckOutcome::NotSaved; }

const char* outcomeText(CheckOutcome outcome) {
    switch (outcome) {
        case CheckOutcome::Failed:
            return "no usable answer";
        case CheckOutcome::NothingNew:
            return "nothing new";
        case CheckOutcome::Applied:
            return "applied";
        case CheckOutcome::CantUse:
            return "can't use these settings";
        case CheckOutcome::NotSaved:
            return "could not save";
    }
    return "";
}
