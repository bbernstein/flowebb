#pragma once
// One week of tides as a compact, checked byte record, for keeping in flash.
// No Arduino includes, so it runs in the native tests.
#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

#include "TideSeries.h"

constexpr int64_t WEEK_S = 604800;
constexpr int WEEK_SLOTS = 1680;  // every 360 s
constexpr int16_t NO_HEIGHT = INT16_MIN;

int32_t weekOf(int64_t t);  // floor, also for t < 0

struct WeekTurn {
    uint32_t second;  // within the week
    int16_t height;   // hundredths of a foot
    bool high;
};

struct TideWeek {
    std::string stationId;
    int32_t week = 0;
    int64_t fetchedAt = 0;
    int32_t offsetBefore = 0, offsetAfter = 0;  // station UTC offsets
    uint16_t offsetChangeSlot = WEEK_SLOTS;     // first slot using offsetAfter
    std::vector<int16_t> heights;               // WEEK_SLOTS long, hundredths of a foot
    std::vector<WeekTurn> turns;

    // Every slot has a height, and the heights show no high or low that is
    // missing from `turns`: the API can leave out either.
    bool complete() const;
};

// False if the series has no height at all inside the week.
bool weekFromSeries(const TideSeries&, int32_t week, TideWeek& out);
std::string encodeWeek(const TideWeek&);
bool decodeWeek(const uint8_t* data, size_t len, TideWeek& out);  // false leaves out untouched
// Joins weeks of one station (the first one's), in any order, keeping only [from, to].
TideSeries seriesFromWeeks(const std::vector<TideWeek>&, int64_t from, int64_t to);
