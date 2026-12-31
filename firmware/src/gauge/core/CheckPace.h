#pragma once
// When to check for settings sent from the website: at once after power-up,
// then hourly at a time each gauge picks at random, so that gauges don't all ask
// together. Every 5 s for a while when the gauge is waiting to be given a
// station. Longer waits after each failure in a row. No Arduino includes, so it
// runs in the native tests.
#include <cstdint>

#include "ElapsedMs.h"

constexpr uint32_t CHECK_EVERY_MS = 3600000, CHOOSING_EVERY_MS = 5000, CHOOSING_FOR_MS = 600000;

class CheckPace {
    ElapsedMs sinceEnd;       // since the last check ended
    ElapsedMs sinceChoosing;  // since "Choose your station" came up
    uint8_t failures = 0;     // in a row
    uint32_t waitMs = 0;      // after an answer, unless checking every 5 s
    bool checked = false;  // a check has ended since power-up
    bool wasChoosing = false;
    bool quick = false;  // checking every 5 s
    bool randomWait = true;  // the next hourly wait is a random part of an hour

public:
    // True from when a check may start until one has ended. `nowMs` here and
    // below is millis() at the call: a time before the last end reads as 49 days
    // after it.
    bool due(uint32_t nowMs, bool choosing);
    // `answered`: FlowEbb said what it has, even nothing. `random` is any 32-bit
    // value.
    void ended(bool answered, uint32_t nowMs, uint32_t random);
};
