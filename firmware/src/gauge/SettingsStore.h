#pragma once
#include <cstddef>
#include <string>

#include "core/GaugeSettings.h"

// Settings kept in flash (NVS namespace "gauge"). Device only.
namespace SettingsStore {
// Defaults if nothing is saved or what is saved no longer parses.
GaugeSettings load(const ScreenInfo* known, int knownCount);
// The whole settings object is one string key, so a power cut leaves either
// the old settings or the new, never a mix.
bool save(const GaugeSettings&);
// Count of recent short power-ups in a row; the owner uses it to set up Wi-Fi
// again.
int shortRuns();
void setShortRuns(int);

// A copy of the Wi-Fi driver's settings from before pairing was opened again.
// It holds the network's name and password: never log or print any of it.
size_t loadOldWifi(void* out, size_t size);  // bytes read; 0 if none, or if larger than size
bool saveOldWifi(const void* data, size_t size);
bool deleteOldWifi();  // true if there is none any more

// The secret of the private link (core/DeviceKey.h): never log, print or serve
// it. Clearing the Wi-Fi keeps it.
std::string loadSecret();  // "" if none or not valid
bool saveSecret(const std::string&);
// Version of the last settings from the website that the gauge dealt with.
std::string loadHandledVersion();  // "" if none
bool saveHandledVersion(const std::string&);
}  // namespace SettingsStore
