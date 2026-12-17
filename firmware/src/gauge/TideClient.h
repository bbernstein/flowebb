#pragma once
#include <cstddef>
#include <cstdint>
#include <functional>

#include "core/GaugeSettings.h"
#include "core/TideSeries.h"

// Requests to FlowEbb's API. Device only. Both calls block until the answer is
// in or has failed, and both give up on a link that has gone quiet.
namespace TideClient {
// Fills `out` only on Ok. ApiError if the request itself failed. `offset` is
// the station's UTC offset now.
ParseResult fetch(const Station&, int64_t now, int32_t offset, TideSeries& out);

// Passes the station list to `write` in blocks, as it arrives: it is too big to
// hold. Calls `onStart` just before the first block, so if that never happened
// nothing was written. True only if the whole list was passed on. Stops when
// `write` returns false.
bool streamStations(std::function<bool(const uint8_t*, size_t)> write, std::function<void()> onStart);
}  // namespace TideClient
