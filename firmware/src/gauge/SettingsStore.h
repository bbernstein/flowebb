#pragma once
#include "core/GaugeSettings.h"

// Settings kept in flash (NVS namespace "gauge"). Device only.
namespace SettingsStore {
// Defaults if nothing is saved or what is saved no longer parses.
GaugeSettings load(const ScreenInfo* known, int knownCount);
// The whole settings object is one string key, so a power cut leaves either
// the old settings or the new, never a mix.
bool save(const GaugeSettings&);
// Count of recent short power-ups in a row; the owner uses it to reset.
int shortRuns();
void setShortRuns(int);
}  // namespace SettingsStore
