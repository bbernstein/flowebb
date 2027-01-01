#pragma once
#include <cstddef>
#include <cstdint>
#include <functional>
#include <string>

#include "core/GaugeSettings.h"
#include "core/TideSeries.h"
#include "core/TideWeek.h"

// Requests to FlowEbb's API. Device only. All calls block until the answer is
// in or has failed, and give up on a link that has gone quiet. They can be called
// from different tasks. Only one runs at a time: the tides and the station list
// wait for the others, for a limited time, and the check for settings gives way.
namespace TideClient {
// Asks for the week with 2 hours added at each end. Fills `out` only on Ok.
// NoAnswer if nothing answered, or another call kept the connection too long.
ParseResult fetchWeek(const Station&, int32_t week, int64_t now, TideWeek& out);

// Passes the station list to `write` in blocks, as it arrives: it is too big to
// hold. Calls `onStart` just before the first block, so if that never happened
// nothing was written. True only if the whole list was passed on. Stops when
// `write` returns false. Waits up to 15 s for another call to end.
bool streamStations(std::function<bool(const uint8_t*, size_t)> write, std::function<void()> onStart);

constexpr int CONNECTION_BUSY = -1000;  // no HTTPClient error is this low

// Asks for the settings sent from the website to the gauge with this key. Returns
// the HTTP status, 0 or less if nothing answered, or CONNECTION_BUSY, at once, if
// another call has the connection. `answer` is filled only on 200, and left empty
// if it is cut short or longer than DEVICE_ANSWER_MAX. Never log the key or the
// answer.
int fetchDeviceSettings(const std::string& key, std::string& answer);
}  // namespace TideClient
