#pragma once
#include <cstdint>
#include <string>

#include "core/GaugeSettings.h"
#include "core/TideSeries.h"
#include "core/TideWeek.h"

// Downloads one week of tides at a time, and checks for settings from the
// website, in a task of its own, so the screen keeps moving. One job at a time,
// of either kind. Device only. Call everything here from loop().
namespace TideFetcher {
struct Result {
    std::string stationId;
    int32_t week;
    ParseResult result;
    TideWeek data;  // filled only on Ok
};

// Never log the key or the answer.
struct CheckResult {
    std::string key;  // what was asked for; the gauge's may have changed since
    int code;         // see TideClient::fetchDeviceSettings()
    std::string answer;
};

bool begin();                                           // starts the task; false if there is no memory for it
bool start(const Station&, int32_t week, int64_t now);  // false if busy, or if begin() failed
bool startCheck(const std::string& key);                // the same
bool busy();                                            // from either start until its result is taken
bool take(Result& out);                                 // true once per finished download
bool takeCheck(CheckResult& out);                       // true once per finished check
}  // namespace TideFetcher
