#pragma once
#include <cstddef>
#include <cstdint>
#include <functional>

#include "core/GaugeSettings.h"
#include "core/TideSeries.h"
#include "core/TideWeek.h"

// Requests to FlowEbb's API. Device only. Both calls block until the answer is
// in or has failed, and both give up on a link that has gone quiet. They can be
// called from different tasks: one waits for the other, for a limited time.
namespace TideClient {
// Asks for the week with 2 hours added at each end. Fills `out` only on Ok.
// NoAnswer if nothing answered, or the other call kept the connection too long.
ParseResult fetchWeek(const Station&, int32_t week, int64_t now, TideWeek& out);

// Passes the station list to `write` in blocks, as it arrives: it is too big to
// hold. Calls `onStart` just before the first block, so if that never happened
// nothing was written. True only if the whole list was passed on. Stops when
// `write` returns false. Waits up to 15 s for a tide download to end.
bool streamStations(std::function<bool(const uint8_t*, size_t)> write, std::function<void()> onStart);
}  // namespace TideClient
