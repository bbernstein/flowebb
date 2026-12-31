#pragma once
// When the next tide download may start: a short pause after a good one, and
// longer waits after each failure in a row. No Arduino includes, so it runs in
// the native tests.
#include <cstdint>

#include "RetryTiming.h"

constexpr uint32_t DOWNLOAD_PAUSE_MS = 5000;

class DownloadPace {
    uint32_t failed = 0;  // in a row
    uint32_t picked = 0;  // the same, but also 0 when a refresh comes due
    bool wasDue = false;
    uint32_t endedAt = 0;
    uint32_t waitMs = 0;

public:
    // `random` is any 32-bit value.
    void ended(bool good, uint32_t nowMs, uint32_t random) {
        failed = good ? 0 : failed + 1;
        picked = good ? 0 : picked + 1;
        endedAt = nowMs;
        waitMs = good ? DOWNLOAD_PAUSE_MS : fetchWaitMs(failed, random);
    }

    // For another station. A pause after the last download stays.
    void forgetFailures() {
        if (failed > 0) waitMs = DOWNLOAD_PAUSE_MS;
        failed = picked = 0;
    }

    bool ready(uint32_t nowMs) const { return nowMs - endedAt >= waitMs; }
    uint32_t failures() const { return failed; }

    // The failure count for nextWeek(). It starts again when refreshDue() turns
    // true, so that earlier failures don't skip the weeks that are due.
    uint32_t pick(bool due) {
        if (due && !wasDue) picked = 0;
        wasDue = due;
        return picked;
    }
};
