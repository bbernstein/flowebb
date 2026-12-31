#include <unity.h>

#include <algorithm>
#include <cstdio>
#include <map>
#include <set>
#include <vector>

#include "gauge/core/DownloadPace.h"
#include "gauge/core/TideWeek.h"
#include "gauge/core/WeekFiles.h"
#include "gauge/core/WeekPlan.h"

void setUp() {}
void tearDown() {}

namespace {

constexpr int32_t CUR = 2900;
constexpr int64_t NOW = CUR * WEEK_S + 1000;
constexpr int32_t FAR_WEEK = CUR + WEEKS_AHEAD;

// Complete weeks `first`..`last`, all fetched at the same time.
std::vector<WeekInfo> stored(int32_t first, int32_t last, int64_t fetchedAt) {
    std::vector<WeekInfo> have;
    for (int32_t w = first; w <= last; w++) have.push_back({w, fetchedAt, true});
    return have;
}

std::vector<WeekInfo> full(int64_t fetchedAt) { return stored(CUR, FAR_WEEK, fetchedAt); }

WeekInfo& at(std::vector<WeekInfo>& have, int32_t week) {
    for (WeekInfo& w : have) {
        if (w.week == week) return w;
    }
    TEST_FAIL_MESSAGE("week not stored");
    return have.front();
}

void drop(std::vector<WeekInfo>& have, int32_t week) {
    for (size_t i = 0; i < have.size(); i++) {
        if (have[i].week == week) {
            have.erase(have.begin() + i);
            return;
        }
    }
}

void fetch(std::vector<WeekInfo>& have, int32_t week, int64_t now) {
    drop(have, week);
    have.push_back({week, now, true});
}

int32_t next(const std::vector<WeekInfo>& have, uint32_t failures = 0) {
    return nextWeek(have, NOW, WEEKS_AHEAD, failures);
}

}  // namespace

void test_newest_fetch() {
    TEST_ASSERT_EQUAL_INT64(0, newestFetch({}));
    TEST_ASSERT_EQUAL_INT64(30, newestFetch({{1, 10, true}, {2, 30, true}, {3, 20, true}}));
}

// Otherwise a gauge whose clock was once ahead would not warn about old tides.
void test_newest_fetch_up_to_now_ignores_later_ones() {
    TEST_ASSERT_EQUAL_INT64(0, newestFetchUpTo({}, 25));
    TEST_ASSERT_EQUAL_INT64(20, newestFetchUpTo({{1, 10, true}, {2, 26, true}, {3, 20, false}}, 25));
    TEST_ASSERT_EQUAL_INT64(25, newestFetchUpTo({{1, 10, true}, {2, 25, true}}, 25));
    TEST_ASSERT_EQUAL_INT64(0, newestFetchUpTo({{1, 26, true}}, 25));
}

void test_fills_an_empty_store_nearest_first_leaving_the_farthest() {
    std::vector<WeekInfo> have;
    for (int32_t w = CUR; w < FAR_WEEK; w++) {
        TEST_ASSERT_EQUAL_INT32(w, next(have));
        fetch(have, w, NOW);
    }
    TEST_ASSERT_EQUAL_INT32(NO_WEEK, next(have));
}

void test_fetches_the_farthest_on_the_twelve_hour_turn() {
    std::vector<WeekInfo> have = stored(CUR, FAR_WEEK - 1, NOW);
    TEST_ASSERT_EQUAL_INT32(NO_WEEK, next(have));
    TEST_ASSERT_EQUAL_INT32(FAR_WEEK, nextWeek(have, NOW + REFRESH_EVERY_S, WEEKS_AHEAD, 0));
}

void test_refreshes_the_oldest_after_twelve_hours() {
    std::vector<WeekInfo> have = full(NOW - REFRESH_EVERY_S + 1);
    at(have, CUR + 9).fetchedAt = NOW - 30 * 86400;
    TEST_ASSERT_EQUAL_INT32(NO_WEEK, next(have));

    have = full(NOW - REFRESH_EVERY_S);
    at(have, CUR + 9).fetchedAt = NOW - 30 * 86400;
    TEST_ASSERT_EQUAL_INT32(CUR + 9, next(have));
}

void test_equally_old_weeks_refresh_farthest_first() {
    std::vector<WeekInfo> have = full(NOW - REFRESH_EVERY_S);
    TEST_ASSERT_EQUAL_INT32(FAR_WEEK, next(have, 0));
    TEST_ASSERT_EQUAL_INT32(FAR_WEEK - 1, next(have, 1));
}

void test_incomplete_current_and_next_weeks_come_before_refreshing() {
    std::vector<WeekInfo> have = full(NOW - REFRESH_EVERY_S);
    at(have, CUR).complete = false;
    at(have, CUR + 1).complete = false;
    TEST_ASSERT_EQUAL_INT32(CUR, next(have, 0));
    TEST_ASSERT_EQUAL_INT32(CUR + 1, next(have, 1));
}

void test_incomplete_current_week_is_refetched_without_waiting() {
    std::vector<WeekInfo> have = full(NOW);
    at(have, CUR).complete = false;
    TEST_ASSERT_EQUAL_INT32(CUR, next(have));
}

// An incomplete week is replaced on every retry, so its fetch time stays fresh.
void test_retrying_an_incomplete_week_does_not_put_off_refreshing() {
    std::vector<WeekInfo> have = full(NOW - REFRESH_EVERY_S);
    at(have, CUR) = {CUR, NOW, false};
    TEST_ASSERT_EQUAL_INT32(CUR, next(have, 0));
    TEST_ASSERT_EQUAL_INT32(FAR_WEEK, next(have, 1));
}

void test_incomplete_week_is_the_only_fetch_while_the_others_are_fresh() {
    std::vector<WeekInfo> have = full(NOW);
    at(have, CUR).complete = false;
    TEST_ASSERT_EQUAL_INT32(CUR, next(have, 0));
    TEST_ASSERT_EQUAL_INT32(CUR, next(have, 1));
}

void test_incomplete_weeks_further_out_are_refetched_without_waiting() {
    std::vector<WeekInfo> have = full(NOW);
    at(have, CUR + 2).complete = false;
    TEST_ASSERT_EQUAL_INT32(CUR + 2, next(have));
}

void test_incomplete_weeks_are_refetched_nearest_first_and_failures_rotate() {
    std::vector<WeekInfo> have = full(NOW);
    for (int32_t w : {CUR + 40, CUR + 1, FAR_WEEK - 1}) at(have, w).complete = false;
    TEST_ASSERT_EQUAL_INT32(CUR + 1, next(have, 0));
    TEST_ASSERT_EQUAL_INT32(CUR + 40, next(have, 1));
    TEST_ASSERT_EQUAL_INT32(FAR_WEEK - 1, next(have, 2));
    TEST_ASSERT_EQUAL_INT32(CUR + 1, next(have, 3));
}

void test_missing_weeks_come_before_incomplete_ones() {
    std::vector<WeekInfo> have = full(NOW);
    at(have, CUR).complete = false;
    at(have, CUR + 5).complete = false;
    drop(have, CUR + 30);
    TEST_ASSERT_EQUAL_INT32(CUR + 30, next(have, 0));
    TEST_ASSERT_EQUAL_INT32(CUR, next(have, 1));
    TEST_ASSERT_EQUAL_INT32(CUR + 5, next(have, 2));
}

void test_the_farthest_incomplete_week_waits_for_the_refresh_turn() {
    std::vector<WeekInfo> have = full(NOW);
    at(have, FAR_WEEK).complete = false;
    TEST_ASSERT_EQUAL_INT32(NO_WEEK, next(have));
    TEST_ASSERT_EQUAL_INT32(FAR_WEEK, nextWeek(have, NOW + REFRESH_EVERY_S, WEEKS_AHEAD, 0));
}

void test_without_flash_an_incomplete_next_week_is_still_refetched() {
    const std::vector<WeekInfo> have = {{CUR, NOW, true}, {CUR + 1, NOW, false}};
    TEST_ASSERT_EQUAL_INT32(CUR + 1, nextWeek(have, NOW, 1, 0));
}

void test_failures_rotate_through_missing_weeks() {
    std::vector<WeekInfo> have = full(NOW);
    drop(have, CUR + 3);
    drop(have, CUR + 5);
    TEST_ASSERT_EQUAL_INT32(CUR + 3, next(have, 0));
    TEST_ASSERT_EQUAL_INT32(CUR + 5, next(have, 1));
    TEST_ASSERT_EQUAL_INT32(CUR + 3, next(have, 2));
}

void test_a_week_that_always_fails_does_not_block_refreshing_the_others() {
    std::vector<WeekInfo> have = full(NOW - REFRESH_EVERY_S);
    std::set<int32_t> tried = {next(have, 0), next(have, 1), next(have, 2)};
    TEST_ASSERT_EQUAL_size_t(3, tried.size());
}

void test_missing_farthest_that_fails_gives_way_to_the_oldest() {
    std::vector<WeekInfo> have = stored(CUR, FAR_WEEK - 1, NOW - REFRESH_EVERY_S);
    at(have, CUR + 7).fetchedAt = NOW - 2 * REFRESH_EVERY_S;
    TEST_ASSERT_EQUAL_INT32(FAR_WEEK, next(have, 0));
    TEST_ASSERT_EQUAL_INT32(CUR + 7, next(have, 1));
}

void test_any_failure_count_picks_a_week() {
    std::vector<WeekInfo> have = full(NOW);
    drop(have, CUR + 3);
    drop(have, CUR + 5);
    TEST_ASSERT_EQUAL_INT32(CUR + 5, next(have, UINT32_MAX));
}

// The clock was ahead when these were stored, then was corrected.
void test_fetch_times_in_the_future_are_refetched_once_each() {
    std::vector<WeekInfo> have = full(NOW + 86400);
    int fetches = 0;
    for (int32_t w = next(have); w != NO_WEEK && fetches <= 58; w = next(have)) {
        fetch(have, w, NOW);
        fetches++;
    }
    TEST_ASSERT_EQUAL_INT(58, fetches);
}

void test_a_future_fetch_time_counts_as_oldest() {
    std::vector<WeekInfo> have = full(NOW - REFRESH_EVERY_S);
    at(have, CUR + 4).fetchedAt = NOW + 1;
    TEST_ASSERT_EQUAL_INT32(CUR + 4, next(have));
}

void test_without_flash_only_one_week_ahead_is_kept() {
    std::vector<WeekInfo> have = {{CUR, NOW, true}};
    TEST_ASSERT_EQUAL_INT32(NO_WEEK, nextWeek(have, NOW, 1, 0));
    TEST_ASSERT_EQUAL_INT32(NO_WEEK, nextWeek(have, NOW + REFRESH_EVERY_S - 1, 1, 0));
    TEST_ASSERT_EQUAL_INT32(CUR + 1, nextWeek(have, NOW + REFRESH_EVERY_S, 1, 0));
}

void test_weeks_before_the_current_one_are_ignored() {
    std::vector<WeekInfo> have = full(NOW);
    have.push_back({CUR - 1, NOW - 90 * 86400, false});
    TEST_ASSERT_EQUAL_INT32(NO_WEEK, next(have));
    for (WeekInfo& w : have) {
        if (w.week >= CUR) w.fetchedAt = NOW - REFRESH_EVERY_S;
    }
    TEST_ASSERT_EQUAL_INT32(FAR_WEEK, next(have));
}

// Stored under a wrong clock: it must not keep the refresh turn open.
void test_weeks_past_the_farthest_are_ignored() {
    std::vector<WeekInfo> have = full(NOW);
    have.push_back({CUR + 1000, NOW + 1000 * WEEK_S, false});
    TEST_ASSERT_EQUAL_INT32(NO_WEEK, next(have));
}

void test_old_weeks_do_not_count_as_recent_contact() {
    std::vector<WeekInfo> have = full(NOW - REFRESH_EVERY_S);
    have.push_back({CUR - 1, NOW, true});
    TEST_ASSERT_EQUAL_INT32(FAR_WEEK, next(have));
}

void test_thirty_days_of_fetches_refresh_every_week() {
    std::vector<WeekInfo> have = full(NOW - REFRESH_EVERY_S);
    std::set<int32_t> fetched;
    const int64_t end = NOW + 30 * 86400;
    for (int64_t now = NOW; now <= end; now += 3600) {
        const int32_t w = nextWeek(have, now, WEEKS_AHEAD, 0);
        if (w == NO_WEEK) continue;
        fetch(have, w, now);
        fetched.insert(w);
    }
    for (int32_t w = weekOf(end); w <= weekOf(end) + WEEKS_AHEAD; w++) {
        TEST_ASSERT_EQUAL_size_t(1, fetched.count(w));
    }
}

void test_a_patchy_answer_never_replaces_a_complete_week() {
    const WeekInfo complete = {CUR, NOW, true};
    TEST_ASSERT_TRUE(shouldReplace(&complete, true));
    TEST_ASSERT_FALSE(shouldReplace(&complete, false));
}

void test_anything_replaces_a_missing_or_incomplete_week() {
    const WeekInfo patchy = {CUR, NOW, false};
    TEST_ASSERT_TRUE(shouldReplace(nullptr, true));
    TEST_ASSERT_TRUE(shouldReplace(nullptr, false));
    TEST_ASSERT_TRUE(shouldReplace(&patchy, true));
    TEST_ASSERT_TRUE(shouldReplace(&patchy, false));
}

// An older copy of the week can still be there when a write failed.
void test_only_a_download_that_was_kept_is_good_after_saving() {
    const std::vector<WeekInfo> have = {{CUR, NOW, false}, {CUR + 1, NOW - 86400, true}};
    TEST_ASSERT_TRUE(goodAfterSave(have, CUR, NOW));
    TEST_ASSERT_FALSE(goodAfterSave(have, CUR + 1, NOW));
    TEST_ASSERT_FALSE(goodAfterSave(have, CUR + 9, NOW));
}

void test_incomplete_weeks_further_out_give_way_to_a_due_refresh() {
    std::vector<WeekInfo> have = full(NOW - REFRESH_EVERY_S);
    at(have, CUR).complete = false;
    at(have, CUR + 2) = {CUR + 2, NOW, false};
    at(have, CUR + 9).fetchedAt = NOW - 30 * 86400;
    drop(have, CUR + 30);
    drop(have, FAR_WEEK);
    const int32_t order[] = {CUR + 30, CUR, FAR_WEEK, CUR + 9, FAR_WEEK - 1};
    for (uint32_t i = 0; i < 5; i++) TEST_ASSERT_EQUAL_INT32(order[i], next(have, i));
}

void test_a_refresh_is_due_12_hours_after_the_newest_complete_week() {
    std::vector<WeekInfo> have = full(NOW - REFRESH_EVERY_S);
    TEST_ASSERT_TRUE(refreshDue(have, NOW, WEEKS_AHEAD));
    TEST_ASSERT_FALSE(refreshDue(have, NOW - 1, WEEKS_AHEAD));
    at(have, CUR + 9) = {CUR + 9, NOW, false};
    TEST_ASSERT_TRUE(refreshDue(have, NOW, WEEKS_AHEAD));
    at(have, CUR + 9).complete = true;
    TEST_ASSERT_FALSE(refreshDue(have, NOW, WEEKS_AHEAD));
    TEST_ASSERT_TRUE(refreshDue(have, NOW, 1));  // that week isn't in range then
}

void test_only_gaps_in_a_stored_week_slow_the_downloads() {
    const WeekInfo complete = {CUR, NOW, true}, patchy = {CUR, NOW, false};
    TEST_ASSERT_TRUE(goodForPace(nullptr, true));
    TEST_ASSERT_TRUE(goodForPace(nullptr, false));
    TEST_ASSERT_TRUE(goodForPace(&patchy, true));
    TEST_ASSERT_TRUE(goodForPace(&complete, true));
    TEST_ASSERT_FALSE(goodForPace(&patchy, false));
    TEST_ASSERT_FALSE(goodForPace(&complete, false));
}

namespace {

// A gauge that starts empty and gets an answer to every request, as main.cpp
// does it: one request at a time, each taking ANSWER_MS.
struct Gauge {
    static constexpr uint32_t ANSWER_MS = 3000;
    std::vector<WeekInfo> have;
    DownloadPace pace;
    FlashState flash;
    // Then nothing new is kept but the current and next week, in memory if need be.
    bool farWritesFail = false, nearWritesFail = false;
    uint64_t ms = 0;
    uint32_t random = 1;
    int requests = 0;
    std::map<int32_t, int> asked;           // times, by week
    std::map<int32_t, int64_t> lastAsked;
    std::map<int32_t, int64_t> firstStored;
    int64_t longestUnasked = 0;  // between two requests for one week
    int64_t oldestCopy = 0;      // age of the oldest complete week that can be fetched again

    Gauge() { flash.mounted(true); }
    int64_t now() const { return NOW + (int64_t)(ms / 1000); }

    int completeWeeks() const {
        int n = 0;
        for (const WeekInfo& w : have) n += w.complete;
        return n;
    }

    // Forgets what was measured so far, not what is stored.
    void measureFromHere() {
        requests = 0;
        asked.clear();
        longestUnasked = oldestCopy = 0;
    }

    void save(const WeekInfo& week) {
        const bool near = week.week <= weekOf(now()) + 1;
        flash.wrote(near ? !nearWritesFail : !farWritesFail);
        if (!near && farWritesFail) return;
        drop(have, week.week);
        have.push_back(week);
        firstStored.insert({week.week, now()});
        while (findWeek(have, weekOf(now()) - 1)) drop(have, weekOf(now()) - 1);
    }

    // `completes` tells whether the answer for a week is complete at this time.
    template <typename F>
    void runWith(int64_t seconds, F completes) {
        const uint64_t end = ms + (uint64_t)seconds * 1000;
        for (; ms < end; ms += 1000) {
            if (!pace.ready((uint32_t)ms)) continue;
            const int ahead = flash.weeksAhead();
            const int32_t week = nextWeek(have, now(), ahead, pace.pick(refreshDue(have, now(), ahead)));
            for (const WeekInfo& w : have) {
                if (w.complete && w.week >= weekOf(now()) && completes(w.week)) {
                    oldestCopy = std::max(oldestCopy, now() - w.fetchedAt);
                }
            }
            if (week == NO_WEEK) {
                ms += 59000;
                continue;
            }
            requests++;
            asked[week]++;
            if (lastAsked.count(week)) longestUnasked = std::max(longestUnasked, now() - lastAsked[week]);
            lastAsked[week] = now();
            ms += ANSWER_MS;
            const bool complete = completes(week);
            const WeekInfo* stored = findWeek(have, week);
            const bool good = goodForPace(stored, complete);
            const int64_t fetchedAt = now();
            if (shouldReplace(stored, complete)) save({week, fetchedAt, complete});
            random = random * 1664525u + 1013904223u;
            pace.ended(good && goodAfterSave(have, week, fetchedAt), (uint32_t)ms, random >> 8);
        }
    }

    void run(int64_t seconds, bool completeAnswers) {
        runWith(seconds, [completeAnswers](int32_t) { return completeAnswers; });
    }

    // How long the farthest week waited to be stored, at worst, once it was one.
    int64_t longestFarthestWait() const {
        int64_t longest = 0;
        for (int32_t w = FAR_WEEK + 1; w <= weekOf(now()) + WEEKS_AHEAD; w++) {
            const auto at = firstStored.find(w);
            const int64_t until = at == firstStored.end() ? now() : at->second;
            longest = std::max(longest, until - (w - WEEKS_AHEAD) * WEEK_S);
        }
        return longest;
    }
};

void report(const char* what, const Gauge& gauge, int days) {
    char line[160];
    snprintf(line, sizeof line, "%s: oldest copy %.1f d, farthest waited %.1f h, week unasked %.1f d, %.1f requests a day",
             what, gauge.oldestCopy / 86400.0, gauge.longestFarthestWait() / 3600.0, gauge.longestUnasked / 86400.0,
             (double)gauge.requests / days);
    TEST_MESSAGE(line);
}

// Long enough for each week to be refreshed several times.
template <typename F>
void assertStillRefreshed(const char* what, F completes) {
    Gauge gauge;
    const int days = 180;
    gauge.runWith(days * 86400, [&](int32_t week) { return completes(week, weekOf(gauge.now())); });
    report(what, gauge, days);
    TEST_ASSERT_LESS_OR_EQUAL_INT64(36 * 3600, gauge.longestFarthestWait());
    TEST_ASSERT_LESS_OR_EQUAL_INT64(35 * 86400, gauge.oldestCopy);
    TEST_ASSERT_LESS_OR_EQUAL_INT(50 * days, gauge.requests);
}

}  // namespace

void test_gaps_in_every_answer_do_not_slow_the_first_fill() {
    Gauge good, patchy;
    good.run(600, true);
    patchy.run(600, false);
    TEST_ASSERT_EQUAL_size_t(WEEKS_AHEAD, good.have.size());
    for (int32_t w = CUR; w < FAR_WEEK; w++) TEST_ASSERT_NOT_NULL(findWeek(patchy.have, w));
}

void test_an_incomplete_fill_is_repaired_within_hours() {
    Gauge gauge;
    gauge.run(6 * 3600, false);
    TEST_ASSERT_EQUAL_INT(0, gauge.completeWeeks());
    const int before = gauge.requests;
    gauge.run(2 * 3600, true);
    for (int32_t w = CUR; w < FAR_WEEK; w++) TEST_ASSERT_TRUE(at(gauge.have, w).complete);
    // Each once: nothing is fetched again meanwhile.
    TEST_ASSERT_LESS_OR_EQUAL_INT(WEEKS_AHEAD + 1, gauge.requests - before);
}

// Some places may never get an answer that counts as complete.
void test_a_station_that_is_never_complete_is_not_asked_too_often() {
    Gauge gauge;
    gauge.run(86400, false);
    gauge.requests = 0;
    gauge.asked.clear();
    const int days = 28;
    gauge.run(days * 86400, false);
    TEST_ASSERT_LESS_OR_EQUAL_INT(40 * days, gauge.requests);
    for (int32_t w = weekOf(gauge.now()); w <= FAR_WEEK; w++) TEST_ASSERT_GREATER_OR_EQUAL_INT(2, gauge.asked[w]);
    char line[80];
    snprintf(line, sizeof line, "%.1f requests a day", (double)gauge.requests / days);
    TEST_MESSAGE(line);
}

void test_a_far_week_that_is_never_complete_does_not_stop_the_refresh() {
    assertStillRefreshed("one far week", [](int32_t week, int32_t) { return week != CUR + 40; });
}

void test_a_current_week_that_is_never_complete_does_not_stop_the_refresh() {
    assertStillRefreshed("current week", [](int32_t week, int32_t current) { return week != current; });
}

void test_every_fifth_week_never_complete_does_not_stop_the_refresh() {
    assertStillRefreshed("every 5th week", [](int32_t week, int32_t) { return week % 5 != 0; });
}

void test_a_station_that_is_never_complete_still_asks_for_every_week() {
    Gauge gauge;
    gauge.run(86400, false);
    gauge.measureFromHere();
    const int days = 90;
    gauge.run(days * 86400, false);
    report("never complete", gauge, days);
    TEST_ASSERT_LESS_OR_EQUAL_INT(40 * days, gauge.requests);
    TEST_ASSERT_LESS_OR_EQUAL_INT64(48 * 3600, gauge.longestFarthestWait());
    TEST_ASSERT_LESS_OR_EQUAL_INT64(14 * 86400, gauge.longestUnasked);
    for (int32_t w = weekOf(gauge.now()); w < weekOf(gauge.now()) + WEEKS_AHEAD; w++) {
        TEST_ASSERT_LESS_OR_EQUAL_INT64(14 * 86400, gauge.now() - gauge.lastAsked[w]);
    }
}

// Far weeks can't be written, but near ones can: each near one brings back the
// weeks ahead, and the first far one is then missing again.
void test_incomplete_weeks_that_cannot_be_kept_are_not_asked_for_in_a_loop() {
    Gauge gauge;
    gauge.farWritesFail = true;
    const int days = 7;
    gauge.run(days * 86400, false);
    report("far writes fail", gauge, days);
    TEST_ASSERT_LESS_OR_EQUAL_INT(50 * days, gauge.requests);
}

// The same with complete far answers. The near weeks that keep the loop going are
// the ones that stay incomplete.
void test_complete_weeks_that_cannot_be_kept_are_not_asked_for_in_a_loop() {
    Gauge gauge;
    gauge.farWritesFail = true;
    const int days = 7;
    gauge.runWith(days * 86400, [](int32_t week) { return week > CUR + 1; });
    report("far writes fail, far complete", gauge, days);
    TEST_ASSERT_LESS_OR_EQUAL_INT(50 * days, gauge.requests);
}

// Old copies of the far weeks are still there, so none is missing.
void test_far_writes_that_start_failing_later_do_not_cause_a_loop() {
    Gauge gauge;
    const auto completes = [](int32_t week) { return week < CUR + 3 || week > CUR + 8; };
    gauge.runWith(30 * 86400, completes);
    TEST_ASSERT_NOT_NULL(findWeek(gauge.have, CUR + 40));
    gauge.measureFromHere();
    gauge.farWritesFail = true;
    const int days = 14;
    gauge.runWith(days * 86400, completes);
    report("far writes fail after 30 days", gauge, days);
    TEST_ASSERT_LESS_OR_EQUAL_INT(50 * days, gauge.requests);
}

void test_failing_writes_do_not_cause_many_requests() {
    const int days = 14;
    for (bool filled : {false, true}) {
        for (int32_t firstComplete : {CUR, CUR + 9}) {
            Gauge gauge;
            const auto completes = [firstComplete](int32_t week) { return week >= firstComplete; };
            if (filled) gauge.runWith(30 * 86400, completes);
            gauge.measureFromHere();
            gauge.farWritesFail = gauge.nearWritesFail = true;
            gauge.runWith(days * 86400, completes);
            report(filled ? "all writes fail after 30 days" : "all writes fail from the start", gauge, days);
            TEST_ASSERT_LESS_OR_EQUAL_INT((firstComplete == CUR ? 4 : 50) * days, gauge.requests);
        }
    }
}

void test_with_working_flash_the_fill_and_the_refresh_keep_their_pace() {
    Gauge gauge;
    gauge.run(8 * 60, true);
    TEST_ASSERT_EQUAL_size_t(WEEKS_AHEAD, gauge.have.size());
    TEST_ASSERT_EQUAL_INT(WEEKS_AHEAD, gauge.requests);
    gauge.measureFromHere();
    const int days = 60;
    gauge.run(days * 86400, true);
    report("all good", gauge, days);
    // One every 12 hours, and one for each week that starts.
    TEST_ASSERT_INT_WITHIN(12, 2 * days, gauge.requests);
    TEST_ASSERT_LESS_OR_EQUAL_INT64(35 * 86400, gauge.oldestCopy);
}

namespace {

void assertHeld(int32_t first, int32_t last, int64_t now, bool flashWorks) {
    const WeekRange held = weeksToHold(now, flashWorks);
    TEST_ASSERT_EQUAL_INT32(first, held.first);
    TEST_ASSERT_EQUAL_INT32(last, held.last);
}

}  // namespace

void test_holds_the_weeks_from_13_hours_ago_to_49_hours_ahead() {
    const int64_t start = CUR * WEEK_S, hour = 3600;
    assertHeld(CUR - 1, CUR, start, true);
    assertHeld(CUR - 1, CUR, start + 13 * hour - 1, true);
    assertHeld(CUR, CUR, start + 13 * hour, true);
    assertHeld(CUR, CUR, start + WEEK_S - 49 * hour - 1, true);
    assertHeld(CUR, CUR + 1, start + WEEK_S - 49 * hour, true);
}

void test_without_flash_the_next_week_is_always_held() {
    const int64_t start = CUR * WEEK_S;
    assertHeld(CUR - 1, CUR + 1, start, false);
    assertHeld(CUR, CUR + 1, start + 3 * 86400, false);
    assertHeld(CUR, CUR + 1, start + WEEK_S - 1, false);
}

void test_an_unset_clock_holds_no_real_week() {
    assertHeld(-1, 0, 5, true);
}

void test_the_week_in_memory_is_listed_instead_of_its_older_file() {
    const std::vector<WeekInfo> listed = listWeeks({{CUR, 10, true}, {CUR + 1, 20, true}}, {{CUR, 30, false}});
    TEST_ASSERT_EQUAL_size_t(2, listed.size());
    for (const WeekInfo& w : listed) {
        TEST_ASSERT_EQUAL_INT64(w.week == CUR ? 30 : 20, w.fetchedAt);
        TEST_ASSERT_EQUAL(w.week != CUR, w.complete);
    }
}

void test_lists_weeks_held_only_in_memory_or_only_in_flash() {
    TEST_ASSERT_EQUAL_size_t(0, listWeeks({}, {}).size());
    TEST_ASSERT_EQUAL_INT32(CUR, listWeeks({}, {{CUR, 10, true}}).at(0).week);
    TEST_ASSERT_EQUAL_INT32(CUR, listWeeks({{CUR, 10, true}}, {}).at(0).week);
}

void test_finds_a_stored_week() {
    const std::vector<WeekInfo> have = {{CUR, NOW, true}, {CUR + 3, NOW, false}};
    TEST_ASSERT_EQUAL_PTR(&have[1], findWeek(have, CUR + 3));
    TEST_ASSERT_NULL(findWeek(have, CUR + 1));
    TEST_ASSERT_NULL(findWeek({}, CUR));
}

void test_the_tides_on_screen_are_read_again_every_hour() {
    TEST_ASSERT_FALSE(showAgainDue(NOW, NOW));
    TEST_ASSERT_FALSE(showAgainDue(NOW, NOW + 3599));
    TEST_ASSERT_TRUE(showAgainDue(NOW, NOW + 3600));
}

// The clock is set some time after power-up, and can be corrected later.
void test_the_tides_on_screen_are_read_again_when_the_clock_jumps() {
    TEST_ASSERT_TRUE(showAgainDue(0, NOW));
    TEST_ASSERT_TRUE(showAgainDue(NOW, NOW + 30 * 86400));
    TEST_ASSERT_TRUE(showAgainDue(NOW, NOW - 30 * 86400));
    // The tides reach far enough back for a small correction.
    TEST_ASSERT_FALSE(showAgainDue(NOW, NOW - 2));
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_newest_fetch);
    RUN_TEST(test_newest_fetch_up_to_now_ignores_later_ones);
    RUN_TEST(test_fills_an_empty_store_nearest_first_leaving_the_farthest);
    RUN_TEST(test_fetches_the_farthest_on_the_twelve_hour_turn);
    RUN_TEST(test_refreshes_the_oldest_after_twelve_hours);
    RUN_TEST(test_equally_old_weeks_refresh_farthest_first);
    RUN_TEST(test_incomplete_current_and_next_weeks_come_before_refreshing);
    RUN_TEST(test_incomplete_current_week_is_refetched_without_waiting);
    RUN_TEST(test_retrying_an_incomplete_week_does_not_put_off_refreshing);
    RUN_TEST(test_incomplete_week_is_the_only_fetch_while_the_others_are_fresh);
    RUN_TEST(test_incomplete_weeks_further_out_are_refetched_without_waiting);
    RUN_TEST(test_incomplete_weeks_are_refetched_nearest_first_and_failures_rotate);
    RUN_TEST(test_missing_weeks_come_before_incomplete_ones);
    RUN_TEST(test_the_farthest_incomplete_week_waits_for_the_refresh_turn);
    RUN_TEST(test_without_flash_an_incomplete_next_week_is_still_refetched);
    RUN_TEST(test_failures_rotate_through_missing_weeks);
    RUN_TEST(test_a_week_that_always_fails_does_not_block_refreshing_the_others);
    RUN_TEST(test_missing_farthest_that_fails_gives_way_to_the_oldest);
    RUN_TEST(test_any_failure_count_picks_a_week);
    RUN_TEST(test_fetch_times_in_the_future_are_refetched_once_each);
    RUN_TEST(test_a_future_fetch_time_counts_as_oldest);
    RUN_TEST(test_without_flash_only_one_week_ahead_is_kept);
    RUN_TEST(test_weeks_before_the_current_one_are_ignored);
    RUN_TEST(test_weeks_past_the_farthest_are_ignored);
    RUN_TEST(test_old_weeks_do_not_count_as_recent_contact);
    RUN_TEST(test_thirty_days_of_fetches_refresh_every_week);
    RUN_TEST(test_a_patchy_answer_never_replaces_a_complete_week);
    RUN_TEST(test_anything_replaces_a_missing_or_incomplete_week);
    RUN_TEST(test_only_gaps_in_a_stored_week_slow_the_downloads);
    RUN_TEST(test_gaps_in_every_answer_do_not_slow_the_first_fill);
    RUN_TEST(test_an_incomplete_fill_is_repaired_within_hours);
    RUN_TEST(test_a_station_that_is_never_complete_is_not_asked_too_often);
    RUN_TEST(test_a_far_week_that_is_never_complete_does_not_stop_the_refresh);
    RUN_TEST(test_a_current_week_that_is_never_complete_does_not_stop_the_refresh);
    RUN_TEST(test_every_fifth_week_never_complete_does_not_stop_the_refresh);
    RUN_TEST(test_a_station_that_is_never_complete_still_asks_for_every_week);
    RUN_TEST(test_incomplete_weeks_that_cannot_be_kept_are_not_asked_for_in_a_loop);
    RUN_TEST(test_complete_weeks_that_cannot_be_kept_are_not_asked_for_in_a_loop);
    RUN_TEST(test_far_writes_that_start_failing_later_do_not_cause_a_loop);
    RUN_TEST(test_failing_writes_do_not_cause_many_requests);
    RUN_TEST(test_with_working_flash_the_fill_and_the_refresh_keep_their_pace);
    RUN_TEST(test_only_a_download_that_was_kept_is_good_after_saving);
    RUN_TEST(test_incomplete_weeks_further_out_give_way_to_a_due_refresh);
    RUN_TEST(test_a_refresh_is_due_12_hours_after_the_newest_complete_week);
    RUN_TEST(test_holds_the_weeks_from_13_hours_ago_to_49_hours_ahead);
    RUN_TEST(test_without_flash_the_next_week_is_always_held);
    RUN_TEST(test_an_unset_clock_holds_no_real_week);
    RUN_TEST(test_the_week_in_memory_is_listed_instead_of_its_older_file);
    RUN_TEST(test_lists_weeks_held_only_in_memory_or_only_in_flash);
    RUN_TEST(test_finds_a_stored_week);
    RUN_TEST(test_the_tides_on_screen_are_read_again_every_hour);
    RUN_TEST(test_the_tides_on_screen_are_read_again_when_the_clock_jumps);
    return UNITY_END();
}
