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
// week that always fails can't block the rest: `failures` is DownloadPace::pick().
int32_t nextWeek(const std::vector<WeekInfo>& have, int64_t now, int weeksAhead, uint32_t failures);
// True when a week is due to be fetched again, though nothing is missing: 12 hours
// after the newest complete one.
bool refreshDue(const std::vector<WeekInfo>& have, int64_t now, int weeksAhead);
int64_t newestFetch(const std::vector<WeekInfo>&);  // 0 if empty

// For "how long since the last download". A time after `now` was stored under a
// wrong clock and says nothing. 0 if there is no other.
int64_t newestFetchUpTo(const std::vector<WeekInfo>&, int64_t now);

// Null if that week isn't in the list. Points into the list.
const WeekInfo* findWeek(const std::vector<WeekInfo>&, int32_t week);

// A patchy answer never replaces a complete week. `stored` is null if there is none.
bool shouldReplace(const WeekInfo* stored, bool newComplete);

// Whether an answer for a week lets the next download start soon. One that fills
// an empty place does, even with gaps, so that they don't slow down the first
// fill. One with gaps for a stored week doesn't, or it would be asked for again
// at once. `stored` is what was there before, null if nothing.
bool goodForPace(const WeekInfo* stored, bool newComplete);
// Whether that still holds once the answer is saved: only if this very download
// can be read back. If not, the week is still missing or old, and would be asked
// for again at once. `fetchedAt` is the download's.
bool goodAfterSave(const std::vector<WeekInfo>& have, int32_t week, int64_t fetchedAt);

// The time around now that is kept in memory for the screens.
constexpr int64_t SHOW_BEFORE_S = 13 * 3600;
constexpr int64_t SHOW_AFTER_S = 49 * 3600;
// True an hour after those tides were taken from the store, or when the clock
// has jumped an hour or more either way, as when it is first set.
bool showAgainDue(int64_t takenAt, int64_t now);

struct WeekRange {
    int32_t first, last;  // both included
};

// The weeks to hold in memory at `now`. Without flash that always includes the
// week after the current one, because nothing else holds it.
WeekRange weeksToHold(int64_t now, bool flashWorks);
// Every week that can be read back, once each. The copy in memory wins: after a
// failed write, the file is the older one.
std::vector<WeekInfo> listWeeks(const std::vector<WeekInfo>& inFlash, const std::vector<WeekInfo>& inMemory);
