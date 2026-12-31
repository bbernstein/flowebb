#pragma once
#include <functional>

#include "core/GaugeSettings.h"
#include "core/SettingsApi.h"

// The settings page and its endpoints, on port 80. Device only. Everything,
// hooks included, runs inside loop().
namespace SettingsServer {
struct Hooks {
    std::function<GaugeSettings()> current;
    std::function<bool(const GaugeSettings&)> apply;  // saves; false if saving failed
    std::function<TideStatus()> tideStatus;
    std::function<void()> forget;  // clears the Wi-Fi and restarts; called after the phone has its answer
    std::function<bool()> newLink;  // replaces the private link; false if saving failed
    std::function<void()> pageSent;  // the page has just been sent, and will ask for the station list
};

void begin(Hooks);  // call once Wi-Fi is up; it keeps working after drops
void loop();        // answers at most one request
}  // namespace SettingsServer
