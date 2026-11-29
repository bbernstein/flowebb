// Host-side unit tests for the fetch-retry backoff in loop() (issue #20).
// Run from firmware/: pio test -e native

#include <unity.h>

#include "services/FetchBackoff.h"

namespace {
const uint32_t kBase = FETCH_RETRY_BASE_MS;
const uint32_t kMax = FETCH_RETRY_MAX_MS;
}  // namespace

void setUp() {}
void tearDown() {}

void test_no_failures_always_allows_attempt() {
    FetchBackoffState s;
    TEST_ASSERT_TRUE(shouldAttemptFetch(s, 0));
    TEST_ASSERT_TRUE(shouldAttemptFetch(s, 123456789UL));
    TEST_ASSERT_EQUAL_UINT32(0, fetchRetryDelayMs(0, kBase, kMax));
}

void test_delay_doubles_then_caps() {
    TEST_ASSERT_EQUAL_UINT32(60000, fetchRetryDelayMs(1, kBase, kMax));
    TEST_ASSERT_EQUAL_UINT32(120000, fetchRetryDelayMs(2, kBase, kMax));
    TEST_ASSERT_EQUAL_UINT32(240000, fetchRetryDelayMs(3, kBase, kMax));
    TEST_ASSERT_EQUAL_UINT32(480000, fetchRetryDelayMs(4, kBase, kMax));
    TEST_ASSERT_EQUAL_UINT32(900000, fetchRetryDelayMs(5, kBase, kMax));
    TEST_ASSERT_EQUAL_UINT32(900000, fetchRetryDelayMs(6, kBase, kMax));
}

void test_saturated_failure_count_does_not_overflow() {
    TEST_ASSERT_EQUAL_UINT32(900000, fetchRetryDelayMs(255, kBase, kMax));
}

void test_one_failure_waits_base_delay() {
    FetchBackoffState s;
    recordFetchFailure(s, 1000);
    TEST_ASSERT_FALSE(shouldAttemptFetch(s, 1000));
    TEST_ASSERT_FALSE(shouldAttemptFetch(s, 1000 + 59999));
    TEST_ASSERT_TRUE(shouldAttemptFetch(s, 1000 + 60000));
}

void test_two_failures_wait_double() {
    FetchBackoffState s;
    recordFetchFailure(s, 1000);
    uint32_t t = 70000;
    recordFetchFailure(s, t);
    TEST_ASSERT_FALSE(shouldAttemptFetch(s, t + 119999));
    TEST_ASSERT_TRUE(shouldAttemptFetch(s, t + 120000));
}

void test_backoff_survives_millis_wraparound() {
    FetchBackoffState s;
    recordFetchFailure(s, 0xFFFFFFF0UL);
    TEST_ASSERT_FALSE(shouldAttemptFetch(s, 0x10UL));
    TEST_ASSERT_TRUE(shouldAttemptFetch(s, (uint32_t)(0xFFFFFFF0UL + kBase)));
}

void test_success_resets_backoff() {
    FetchBackoffState s;
    recordFetchFailure(s, 1000);
    recordFetchFailure(s, 2000);
    recordFetchSuccess(s);
    TEST_ASSERT_EQUAL_UINT8(0, s.failures);
    TEST_ASSERT_TRUE(shouldAttemptFetch(s, 2001));
}

void test_failure_count_saturates() {
    FetchBackoffState s;
    for (int i = 0; i < 300; i++) recordFetchFailure(s, 1000);
    TEST_ASSERT_EQUAL_UINT8(255, s.failures);
}

void test_restart_threshold() {
    FetchBackoffState s;
    for (int i = 0; i < 7; i++) recordFetchFailure(s, 1000);
    TEST_ASSERT_FALSE(shouldRestartAfterFetchFailures(s));
    recordFetchFailure(s, 1000);
    TEST_ASSERT_TRUE(shouldRestartAfterFetchFailures(s));
}

int main(int, char**) {
    UNITY_BEGIN();
    RUN_TEST(test_no_failures_always_allows_attempt);
    RUN_TEST(test_delay_doubles_then_caps);
    RUN_TEST(test_saturated_failure_count_does_not_overflow);
    RUN_TEST(test_one_failure_waits_base_delay);
    RUN_TEST(test_two_failures_wait_double);
    RUN_TEST(test_backoff_survives_millis_wraparound);
    RUN_TEST(test_success_resets_backoff);
    RUN_TEST(test_failure_count_saturates);
    RUN_TEST(test_restart_threshold);
    return UNITY_END();
}
