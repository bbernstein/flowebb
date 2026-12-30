#include <unity.h>

#include <set>
#include <vector>

#include "gauge/core/TideWeek.h"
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

void test_incomplete_weeks_further_out_wait_their_turn() {
    std::vector<WeekInfo> have = full(NOW);
    at(have, CUR + 2).complete = false;
    TEST_ASSERT_EQUAL_INT32(NO_WEEK, next(have));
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
    RUN_TEST(test_incomplete_weeks_further_out_wait_their_turn);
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
