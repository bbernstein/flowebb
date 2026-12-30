#pragma once
// Which week of tides to download next. No Arduino includes, so it runs in the
// native tests.
#include <cstdint>
#include <vector>

constexpr int WEEKS_AHEAD = 57;
constexpr int64_t REFRESH_EVERY_S = 12 * 3600;
constexpr int32_t NO_WEEK = INT32_MIN;

// What is known about one stored week.
struct WeekInfo {
    int32_t week;
    int64_t fetchedAt;
    bool complete;
};

// The week to download at `now`, or NO_WEEK. weeksAhead is WEEKS_AHEAD, or 1
// when flash can't be used. Each failure moves on to the next candidate, so one
// week that always fails can't block the rest.
int32_t nextWeek(const std::vector<WeekInfo>& have, int64_t now, int weeksAhead, uint32_t failures);
int64_t newestFetch(const std::vector<WeekInfo>&);  // 0 if empty
