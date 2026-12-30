#pragma once
#include <cstdint>
#include <string>
#include <vector>

#include "core/TideSeries.h"
#include "core/TideWeek.h"
#include "core/WeekPlan.h"

// The chosen station's weeks of tides: one file each in flash (LittleFS), and
// the ones around now in memory too. Device only. Call only from setup() and
// loop(). If flash can't be used, the weeks in memory still work.
namespace TideStore {
// Deletes damaged files and other stations', but none for age: the clock may be
// wrong at power-up.
void begin(const std::string& stationId, int64_t now);
// Another station deletes all files; the same one changes nothing.
void useStation(const std::string& stationId);
// The week must be the chosen station's. Replaces what is stored for that week;
// see shouldReplace(). Also deletes weeks that are over. False if it could not
// be written to flash; memory is still updated.
bool save(const TideWeek&, int64_t now);
// Only weeks that can be read back, in no particular order. Changed by every
// other call here, so don't hold on to the reference.
const std::vector<WeekInfo>& weeks();
int weeksAhead();  // for nextWeek(): WEEKS_AHEAD, or 1 if flash can't be used
// The tides from SHOW_BEFORE_S before `now` to SHOW_AFTER_S after it.
// fetchedAt is the newest of all weeks, so it tells when the gauge last had contact.
TideSeries around(int64_t now);
}  // namespace TideStore
