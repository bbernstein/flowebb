#pragma once
#include <cstdint>
#include <string>

#include "core/GaugeSettings.h"
#include "core/TideSeries.h"
#include "core/TideWeek.h"

// Downloads one week of tides at a time in its own task, so the screen keeps
// moving. Device only. Call everything here from loop().
namespace TideFetcher {
struct Result {
    std::string stationId;
    int32_t week;
    ParseResult result;
    TideWeek data;  // filled only on Ok
};

bool begin();                                           // starts the task; false if there is no memory for it
bool start(const Station&, int32_t week, int64_t now);  // false if busy, or if begin() failed
bool busy();                                            // from start() until its result is taken
bool take(Result& out);                                 // true once per finished download
}  // namespace TideFetcher
