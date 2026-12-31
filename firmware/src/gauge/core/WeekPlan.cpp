#include "WeekPlan.h"

#include <algorithm>

#include "TideWeek.h"

const WeekInfo* findWeek(const std::vector<WeekInfo>& have, int32_t week) {
    for (const WeekInfo& w : have) {
        if (w.week == week) return &w;
    }
    return nullptr;
}

int64_t newestFetch(const std::vector<WeekInfo>& have) {
    if (have.empty()) return 0;
    int64_t newest = have.front().fetchedAt;
    for (const WeekInfo& w : have) newest = std::max(newest, w.fetchedAt);
    return newest;
}

int64_t newestFetchUpTo(const std::vector<WeekInfo>& have, int64_t now) {
    int64_t newest = 0;
    for (const WeekInfo& w : have) {
        if (w.fetchedAt <= now) newest = std::max(newest, w.fetchedAt);
    }
    return newest;
}

// Weeks outside the range, such as ones stored under a wrong clock, don't count.
static std::vector<WeekInfo> weeksInRange(const std::vector<WeekInfo>& have, int64_t now, int weeksAhead) {
    const int32_t current = weekOf(now);
    std::vector<WeekInfo> kept;
    for (const WeekInfo& w : have) {
        if (w.week >= current && w.week <= current + weeksAhead) kept.push_back(w);
    }
    return kept;
}

bool refreshDue(const std::vector<WeekInfo>& have, int64_t now, int weeksAhead) {
    // Only complete weeks count here. An incomplete one is replaced on every
    // retry, and would keep the refresh from ever coming due.
    std::vector<WeekInfo> complete;
    for (const WeekInfo& w : weeksInRange(have, now, weeksAhead)) {
        if (w.complete) complete.push_back(w);
    }
    const int64_t newest = newestFetch(complete);
    return newest > now || newest <= now - REFRESH_EVERY_S;
}

int32_t nextWeek(const std::vector<WeekInfo>& have, int64_t now, int weeksAhead, uint32_t failures) {
    const int32_t current = weekOf(now);
    const int32_t farthest = current + weeksAhead;
    std::vector<WeekInfo> kept = weeksInRange(have, now, weeksAhead);

    std::vector<int32_t> candidates;
    const auto addIncomplete = [&kept, &candidates](int32_t first, int32_t last) {
        for (int32_t week = first; week <= last; week++) {
            const WeekInfo* w = findWeek(kept, week);
            if (w && !w->complete) candidates.push_back(week);
        }
    };
    // The farthest week is left for the refresh turn: all gauges cross into a
    // new week at the same moment.
    for (int32_t week = current; week < farthest; week++) {
        if (!findWeek(kept, week)) candidates.push_back(week);
    }
    // The next week is retried even when it is the farthest, as it is without flash.
    addIncomplete(current, current + 1);

    if (refreshDue(have, now, weeksAhead)) {
        if (!findWeek(kept, farthest)) candidates.push_back(farthest);
        // Oldest first. A time in the future can't be trusted, so it counts as
        // oldest. Of equally old weeks, the farther one goes first: it has
        // longest still to be used.
        std::sort(kept.begin(), kept.end(), [now](const WeekInfo& a, const WeekInfo& b) {
            const int64_t fa = a.fetchedAt > now ? INT64_MIN : a.fetchedAt;
            const int64_t fb = b.fetchedAt > now ? INT64_MIN : b.fetchedAt;
            return fa != fb ? fa < fb : a.week > b.week;
        });
        for (const WeekInfo& w : kept) candidates.push_back(w.week);
    } else {
        // Only now, or weeks that never become complete would hold up the refresh.
        addIncomplete(current + 2, farthest - 1);
    }

    if (candidates.empty()) return NO_WEEK;
    return candidates[failures % candidates.size()];
}

bool shouldReplace(const WeekInfo* stored, bool newComplete) {
    return !stored || !stored->complete || newComplete;
}

bool goodForPace(const WeekInfo* stored, bool newComplete) { return !stored || newComplete; }

bool goodAfterSave(const std::vector<WeekInfo>& have, int32_t week, int64_t fetchedAt) {
    const WeekInfo* kept = findWeek(have, week);
    return kept && kept->fetchedAt == fetchedAt;
}

bool showAgainDue(int64_t takenAt, int64_t now) {
    constexpr int64_t HOUR = 3600;
    return now - takenAt >= HOUR || takenAt - now >= HOUR;
}

WeekRange weeksToHold(int64_t now, bool flashWorks) {
    WeekRange held = {weekOf(now - SHOW_BEFORE_S), weekOf(now + SHOW_AFTER_S)};
    if (!flashWorks) held.last = std::max(held.last, weekOf(now) + 1);
    return held;
}

std::vector<WeekInfo> listWeeks(const std::vector<WeekInfo>& inFlash, const std::vector<WeekInfo>& inMemory) {
    std::vector<WeekInfo> all = inMemory;
    for (const WeekInfo& w : inFlash) {
        if (!findWeek(inMemory, w.week)) all.push_back(w);
    }
    return all;
}
