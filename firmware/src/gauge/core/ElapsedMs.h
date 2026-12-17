#pragma once
// Milliseconds since a moment, fed from millis(). millis() starts over every
// 49.7 days; this stops at the maximum instead, so "20 seconds since we joined"
// is true once and never again. No Arduino includes, so it runs in the native
// tests.
#include <cstdint>

class ElapsedMs {
    uint32_t last = 0;
    uint32_t total = 0;

public:
    void restart(uint32_t nowMs) {
        last = nowMs;
        total = 0;
    }

    // Call often: a gap of more than 49.7 days between calls can't be seen.
    void update(uint32_t nowMs) {
        uint32_t step = nowMs - last;
        last = nowMs;
        total = step > UINT32_MAX - total ? UINT32_MAX : total + step;
    }

    uint32_t ms() const { return total; }
};
