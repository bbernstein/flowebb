#pragma once
// The gauge's check for settings sent from the website: the request, and what
// the answer means. The key can read the gauge's settings, so never log it or
// the request body. No Arduino includes, so it runs in the native tests.
#include <ArduinoJson.h>

#include <cstddef>
#include <string>

#include "GaugeSettings.h"

// An answer is a few hundred bytes. A longer one isn't read.
constexpr size_t DEVICE_ANSWER_MAX = 4096;

std::string deviceSettingsRequestBody(const std::string& key);  // key as a GraphQL variable

enum class CheckKind {
    Failed,    // no answer to believe: ask again later
    Nothing,   // nothing has been sent to this gauge
    Settings,  // `settings` can be applied
    Unusable   // something was sent that this gauge can't accept
};

struct CheckAnswer {
    CheckKind kind = CheckKind::Failed;
    std::string version;     // for Settings and Unusable
    GaugeSettings settings;  // for Settings only
};

// `current` supplies the screens if the answer names none this gauge knows.
// The input comes from the network, so every field is checked. `alloc` lets the
// tests run out of memory; null uses the default heap.
CheckAnswer parseDeviceSettings(const char* json, size_t len, const ScreenInfo* known, int knownCount,
                                const GaugeSettings& current, ArduinoJson::Allocator* alloc = nullptr);
