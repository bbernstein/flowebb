#pragma once
// What the device's settings server answers. No Arduino includes, so it runs in
// the native tests.
#include <cstddef>
#include <cstdint>
#include <string>

#include "GaugeSettings.h"
#include "TideSeries.h"

enum class TideStatus { Loading, Ok, None };

// `tried`: a request for the chosen station has finished, well or badly.
TideStatus tideStatus(const TideSeries&, bool tried, int64_t now);

// The settings, plus what the page needs to show them.
std::string settingsReply(const GaugeSettings&, const ScreenInfo* available, int availableCount, TideStatus);
std::string errorReply(const std::string& reason);

// FlowEbb's API reports most failures with status 200 and a body that starts
// with the errors. `start` is the first part of the body.
bool isApiError(const char* start, size_t len);
