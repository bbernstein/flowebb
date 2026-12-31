#pragma once
// The gauge's check for settings sent from the website: the request, and what
// the answer means. The key can read the gauge's settings, so never log it or
// the request body. No Arduino includes, so it runs in the native tests.
#include <ArduinoJson.h>

#include <cstddef>
#include <functional>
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

enum class CheckOutcome {
    Failed,      // no usable answer
    NothingNew,  // nothing sent, or already dealt with
    Applied,
    CantUse,  // skipped, and not looked at again
    NotSaved  // flash can't be written: try again later
};

// Does what the answer asks for. `apply` saves and shows settings; false if they
// can't be saved. `handled` is the version last dealt with. A version that can't
// be saved is still remembered here, so it comes back only after a restart.
CheckOutcome actOnAnswer(const CheckAnswer&, std::string& handled,
                         const std::function<bool(const GaugeSettings&)>& apply,
                         const std::function<bool(const std::string&)>& saveVersion);

bool isAnswered(CheckOutcome);  // for CheckPace::ended()
const char* outcomeText(CheckOutcome);  // for the log
