// When the gauge checks for settings from the website.
// Run from firmware/: pio test -e native

#include <unity.h>

#include <initializer_list>

#include "gauge/core/CheckPace.h"

namespace {

constexpr uint32_t HOUR = 3600000;
constexpr uint32_t MINUTE = 60000;
constexpr uint32_t DAY = 24 * HOUR;

// Not due 1 ms before `at + wait`, then due.
void assertDueAfter(CheckPace& pace, uint32_t at, uint32_t wait, bool choosing = false) {
    if (wait > 0) TEST_ASSERT_FALSE(pace.due(at + wait - 1, choosing));
    TEST_ASSERT_TRUE(pace.due(at + wait, choosing));
}

// Checks every 5 s from `from` until `until`. Returns when the last one ended.
uint32_t chooseUntil(CheckPace& pace, uint32_t from, uint32_t until, uint32_t random) {
    uint32_t at = from;
    pace.ended(true, at, random);
    while (at - from + 5000 < until - from) {
        assertDueAfter(pace, at, 5000, true);
        at += 5000;
        pace.ended(true, at, random);
    }
    return at;
}

}  // namespace

void setUp() {}
void tearDown() {}

void test_due_at_once_after_power_up() {
    CheckPace pace;
    TEST_ASSERT_TRUE(pace.due(0, false));
    CheckPace choosing;
    TEST_ASSERT_TRUE(choosing.due(0, true));
    CheckPace late;
    TEST_ASSERT_TRUE(late.due(0xFFFFFFFFu, false));
}

void test_the_first_wait_is_random_then_hourly() {
    const uint32_t randoms[] = {0, 1, UINT32_MAX, HOUR};
    for (uint32_t r : randoms) {
        CheckPace pace;
        TEST_ASSERT_TRUE(pace.due(0, false));
        pace.ended(true, 2000, r);
        uint32_t at = 2000;
        const uint32_t first = r % (HOUR + 1);
        TEST_ASSERT_TRUE(first <= HOUR);
        assertDueAfter(pace, at, first);
        at += first;
        for (int i = 0; i < 3; i++) {
            pace.ended(true, at, r);
            assertDueAfter(pace, at, CHECK_EVERY_MS);
            at += CHECK_EVERY_MS;
        }
    }
}

void test_the_first_answer_after_failures_still_gets_the_random_wait() {
    CheckPace pace;
    pace.ended(false, 0, 0);
    pace.ended(true, MINUTE, 7 * MINUTE);
    assertDueAfter(pace, MINUTE, 7 * MINUTE);
}

void test_stays_due_until_a_check_ends() {
    CheckPace pace;
    pace.ended(true, 0, 10);
    TEST_ASSERT_TRUE(pace.due(10, false));
    TEST_ASSERT_TRUE(pace.due(5000, false));
}

void test_every_5_s_while_choosing_for_10_minutes_then_hourly() {
    CheckPace pace;
    TEST_ASSERT_TRUE(pace.due(0, true));
    uint32_t at = chooseUntil(pace, 0, CHOOSING_FOR_MS, HOUR);
    TEST_ASSERT_EQUAL_UINT32(CHOOSING_FOR_MS - 5000, at);
    TEST_ASSERT_FALSE(pace.due(CHOOSING_FOR_MS, true));  // the window has closed
    for (int i = 0; i < 3; i++) {
        assertDueAfter(pace, at, HOUR, true);
        at += HOUR;
        pace.ended(true, at, 12345);
    }
}

// Gauges with no station that were powered up together must not stay together.
void test_the_hourly_checks_after_choosing_are_spread_out_too() {
    for (bool stillChoosing : {true, false}) {
        CheckPace pace;
        TEST_ASSERT_TRUE(pace.due(0, true));
        const uint32_t last = chooseUntil(pace, 0, CHOOSING_FOR_MS, 20 * MINUTE);
        assertDueAfter(pace, last, 20 * MINUTE, stillChoosing);
        pace.ended(true, last + 20 * MINUTE, 1);
        assertDueAfter(pace, last + 20 * MINUTE, HOUR, stillChoosing);
    }
}

// The last 5 s check fails, and the 10 minutes are over before the next answer.
void test_a_failure_at_the_end_of_choosing_keeps_the_random_wait() {
    CheckPace pace;
    TEST_ASSERT_TRUE(pace.due(0, true));
    uint32_t at = chooseUntil(pace, 1000, CHOOSING_FOR_MS - 5000, HOUR);
    assertDueAfter(pace, at, 5000, true);
    TEST_ASSERT_TRUE(at + 5000 < CHOOSING_FOR_MS);
    at = CHOOSING_FOR_MS + 1000;
    pace.ended(false, at, 0);
    assertDueAfter(pace, at, MINUTE, true);
    at += MINUTE;
    pace.ended(false, at, 0);  // a second failure doesn't lose it either
    assertDueAfter(pace, at, 2 * MINUTE, true);
    at += 2 * MINUTE;
    pace.ended(true, at, 20 * MINUTE);
    assertDueAfter(pace, at, 20 * MINUTE, true);
    at += 20 * MINUTE;
    pace.ended(true, at, 1);
    assertDueAfter(pace, at, HOUR, true);
}

void test_choosing_again_starts_10_more_minutes() {
    CheckPace pace;
    TEST_ASSERT_TRUE(pace.due(0, false));
    pace.ended(true, 0, HOUR);
    TEST_ASSERT_FALSE(pace.due(5000, false));
    TEST_ASSERT_TRUE(pace.due(5000, true));  // the window opens here
    pace.ended(true, 5000, HOUR);
    TEST_ASSERT_FALSE(pace.due(10000, false));  // off
    TEST_ASSERT_TRUE(pace.due(10000, true));    // on again
    pace.ended(true, 10000, HOUR);
    const uint32_t later = 10000 + CHOOSING_FOR_MS - 1;
    TEST_ASSERT_TRUE(pace.due(later, true));
    pace.ended(true, later, HOUR);
    TEST_ASSERT_FALSE(pace.due(later + 5000, true));  // the window has closed
}

void test_failures_wait_longer_and_one_answer_ends_that() {
    const uint32_t minutes[] = {1, 2, 4, 8, 15, 15};
    for (bool choosing : {false, true}) {
        CheckPace pace;
        TEST_ASSERT_TRUE(pace.due(0, choosing));
        uint32_t at = 0;
        for (uint32_t m : minutes) {
            pace.ended(false, at, UINT32_MAX);
            assertDueAfter(pace, at, m * MINUTE, choosing);
            at += m * MINUTE;
        }
        pace.ended(true, at, HOUR);
        // By now the choosing window has closed.
        assertDueAfter(pace, at, HOUR, choosing);
        at += HOUR;
        pace.ended(false, at, 0);
        assertDueAfter(pace, at, MINUTE, choosing);  // counting from 1 again
    }
}

void test_an_answer_after_failures_brings_back_5_s_while_choosing() {
    CheckPace pace;
    TEST_ASSERT_TRUE(pace.due(0, true));
    pace.ended(false, 0, 0);
    assertDueAfter(pace, 0, MINUTE, true);
    pace.ended(true, MINUTE, 0);
    assertDueAfter(pace, MINUTE, 5000, true);
}

void test_very_many_failures_still_wait_15_minutes() {
    CheckPace pace;
    for (int i = 0; i < 600; i++) pace.ended(false, 0, 0);
    assertDueAfter(pace, 0, 15 * MINUTE);
}

void test_correct_across_the_millis_wrap() {
    const uint32_t start = UINT32_MAX - 1000;
    CheckPace pace;
    TEST_ASSERT_TRUE(pace.due(start, false));
    pace.ended(true, start, 5000);
    assertDueAfter(pace, start, 5000);
    pace.ended(true, start + 5000, 0);
    assertDueAfter(pace, start + 5000, HOUR);

    CheckPace choosing;
    TEST_ASSERT_TRUE(choosing.due(start, true));
    const uint32_t at = chooseUntil(choosing, start, start + CHOOSING_FOR_MS, HOUR);
    TEST_ASSERT_FALSE(choosing.due(start + CHOOSING_FOR_MS, true));
    assertDueAfter(choosing, at, HOUR, true);

    CheckPace failing;
    failing.ended(false, start, 0);
    assertDueAfter(failing, start, MINUTE);
}

void test_months_of_running_never_bring_back_the_5_s_checks() {
    CheckPace pace;
    TEST_ASSERT_TRUE(pace.due(0, true));
    pace.ended(true, 0, 0);
    TEST_ASSERT_TRUE(pace.due(CHOOSING_FOR_MS, true));
    pace.ended(true, CHOOSING_FOR_MS, HOUR);
    uint32_t at = CHOOSING_FOR_MS;  // wraps about twice in 100 days
    for (uint32_t i = 0; i < 100 * 24; i++) {
        TEST_ASSERT_FALSE(pace.due(at + 5000, true));
        at += HOUR;
        TEST_ASSERT_TRUE(pace.due(at, true));
        pace.ended(true, at, HOUR);
    }
}

// The gauge may go a long time without asking, then ask again.
void test_due_after_a_long_time_without_asking() {
    CheckPace pace;
    pace.ended(true, 0, HOUR);
    for (uint32_t day = 1; day <= 60; day++) TEST_ASSERT_TRUE(pace.due(day * DAY, false));
}

// The station list had the connection. That is neither an answer nor a failure.
void test_giving_way_waits_10_s_and_changes_nothing_else() {
    for (bool choosing : {false, true}) {
        CheckPace pace;
        TEST_ASSERT_TRUE(pace.due(1000, choosing));
        pace.gaveWay(2000);
        assertDueAfter(pace, 2000, 10000, choosing);
        pace.gaveWay(12000);  // still taken
        assertDueAfter(pace, 12000, 10000, choosing);
        pace.ended(false, 23000, 0);
        assertDueAfter(pace, 23000, MINUTE, choosing);  // the first failure, not the third
        pace.gaveWay(83000);
        assertDueAfter(pace, 83000, 10000, choosing);
        pace.ended(false, 94000, 0);
        assertDueAfter(pace, 94000, 2 * MINUTE, choosing);  // the failures still count
        pace.ended(true, 214000, 7 * MINUTE);
        assertDueAfter(pace, 214000, choosing ? 5000 : 7 * MINUTE, choosing);
    }
}

void test_giving_way_across_the_millis_wrap() {
    CheckPace pace;
    const uint32_t start = UINT32_MAX - 3000;
    TEST_ASSERT_TRUE(pace.due(start, false));
    pace.gaveWay(start);
    assertDueAfter(pace, start, 10000);
}

// Opening the gauge's page also gives way, at any time, not only when a check is due.
void test_giving_way_never_shortens_a_longer_wait() {
    CheckPace hourly;
    TEST_ASSERT_TRUE(hourly.due(0, false));
    hourly.ended(true, 0, 0);
    TEST_ASSERT_TRUE(hourly.due(0, false));
    hourly.ended(true, 0, 0);  // hourly from here
    TEST_ASSERT_FALSE(hourly.due(MINUTE, false));
    hourly.gaveWay(MINUTE);
    TEST_ASSERT_FALSE(hourly.due(MINUTE + 10000, false));
    assertDueAfter(hourly, 0, HOUR);

    CheckPace failing;
    TEST_ASSERT_TRUE(failing.due(0, false));
    failing.ended(false, 0, 0);
    TEST_ASSERT_FALSE(failing.due(1000, false));
    failing.gaveWay(1000);
    TEST_ASSERT_FALSE(failing.due(11000, false));
    assertDueAfter(failing, 0, MINUTE);
    failing.ended(false, MINUTE, 0);
    assertDueAfter(failing, MINUTE, 2 * MINUTE);  // the second failure
}

void test_giving_way_near_the_end_of_a_wait_adds_at_most_10_s() {
    CheckPace pace;
    TEST_ASSERT_TRUE(pace.due(0, false));
    pace.ended(false, 0, 0);
    TEST_ASSERT_FALSE(pace.due(MINUTE - 1000, false));
    pace.gaveWay(MINUTE - 1000);
    assertDueAfter(pace, MINUTE - 1000, 10000);
}

// A page opened again and again can't put checks off for good.
void test_giving_way_over_and_over_holds_a_check_for_a_minute_at_most() {
    for (uint32_t every : {20u, 3000u, 9999u}) {
        for (uint32_t start : {0u, UINT32_MAX - 30000}) {
            CheckPace pace;
            uint32_t waited = 0;
            pace.gaveWay(start);
            while (!pace.due(start + waited, true)) {
                TEST_ASSERT_TRUE(waited < MINUTE);
                waited += every;
                pace.gaveWay(start + waited);
            }
            TEST_ASSERT_TRUE(waited > 40000);
            // The next check can be held again.
            pace.ended(true, start + waited, 0);
            pace.gaveWay(start + waited);
            assertDueAfter(pace, start + waited, 10000, true);
        }
    }
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_due_at_once_after_power_up);
    RUN_TEST(test_the_first_wait_is_random_then_hourly);
    RUN_TEST(test_the_first_answer_after_failures_still_gets_the_random_wait);
    RUN_TEST(test_stays_due_until_a_check_ends);
    RUN_TEST(test_every_5_s_while_choosing_for_10_minutes_then_hourly);
    RUN_TEST(test_the_hourly_checks_after_choosing_are_spread_out_too);
    RUN_TEST(test_a_failure_at_the_end_of_choosing_keeps_the_random_wait);
    RUN_TEST(test_choosing_again_starts_10_more_minutes);
    RUN_TEST(test_failures_wait_longer_and_one_answer_ends_that);
    RUN_TEST(test_an_answer_after_failures_brings_back_5_s_while_choosing);
    RUN_TEST(test_very_many_failures_still_wait_15_minutes);
    RUN_TEST(test_correct_across_the_millis_wrap);
    RUN_TEST(test_months_of_running_never_bring_back_the_5_s_checks);
    RUN_TEST(test_due_after_a_long_time_without_asking);
    RUN_TEST(test_giving_way_waits_10_s_and_changes_nothing_else);
    RUN_TEST(test_giving_way_across_the_millis_wrap);
    RUN_TEST(test_giving_way_never_shortens_a_longer_wait);
    RUN_TEST(test_giving_way_near_the_end_of_a_wait_adds_at_most_10_s);
    RUN_TEST(test_giving_way_over_and_over_holds_a_check_for_a_minute_at_most);
    return UNITY_END();
}
