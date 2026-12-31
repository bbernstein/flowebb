#include <unity.h>

#include <initializer_list>

#include "gauge/core/RetryTiming.h"

void setUp() {}
void tearDown() {}

namespace {

void assertWait(uint32_t failures, uint32_t full) {
    for (uint32_t random : {0u, 1u, 12345678u, full / 2, full / 2 + 1, UINT32_MAX}) {
        const uint32_t ms = fetchWaitMs(failures, random);
        TEST_ASSERT_GREATER_OR_EQUAL_UINT32(full / 2, ms);
        TEST_ASSERT_LESS_OR_EQUAL_UINT32(full, ms);
    }
}

}  // namespace

void test_no_wait_without_a_failure() {
    TEST_ASSERT_EQUAL_UINT32(0, fetchWaitMs(0, 0));
    TEST_ASSERT_EQUAL_UINT32(0, fetchWaitMs(0, UINT32_MAX));
}

void test_wait_doubles_up_to_an_hour() {
    assertWait(1, 60000);
    assertWait(2, 120000);
    assertWait(6, 1920000);
    assertWait(7, 3600000);
}

// Months offline: the count must not overflow the shift.
void test_wait_stays_at_an_hour_for_any_failure_count() {
    assertWait(33, 3600000);
    assertWait(1000, 3600000);
    assertWait(UINT32_MAX, 3600000);
}

void test_random_spreads_the_wait_over_the_upper_half() {
    TEST_ASSERT_EQUAL_UINT32(30000, fetchWaitMs(1, 0));
    TEST_ASSERT_EQUAL_UINT32(60000, fetchWaitMs(1, 30000));
}

void test_wifi_retries_slow_down_after_ten_minutes() {
    TEST_ASSERT_EQUAL_UINT32(30000, wifiRetryMs(0));
    TEST_ASSERT_EQUAL_UINT32(30000, wifiRetryMs(599999));
    TEST_ASSERT_EQUAL_UINT32(300000, wifiRetryMs(600000));
    TEST_ASSERT_EQUAL_UINT32(300000, wifiRetryMs(UINT32_MAX));
}

void test_radio_restarts_after_a_day_without_contact_at_most_daily() {
    TEST_ASSERT_TRUE(radioRestartDue(86400000, 86400000));
    TEST_ASSERT_TRUE(radioRestartDue(UINT32_MAX, UINT32_MAX));
    TEST_ASSERT_FALSE(radioRestartDue(86399999, 86400000));
    TEST_ASSERT_FALSE(radioRestartDue(86400000, 86399999));
}

void test_pairing_ends_after_fifteen_minutes_only_with_an_old_network() {
    TEST_ASSERT_FALSE(pairingOver(true, 0));
    TEST_ASSERT_FALSE(pairingOver(true, 899999));
    TEST_ASSERT_TRUE(pairingOver(true, 900000));
    TEST_ASSERT_TRUE(pairingOver(true, UINT32_MAX));
    TEST_ASSERT_FALSE(pairingOver(false, UINT32_MAX));
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_no_wait_without_a_failure);
    RUN_TEST(test_wait_doubles_up_to_an_hour);
    RUN_TEST(test_wait_stays_at_an_hour_for_any_failure_count);
    RUN_TEST(test_random_spreads_the_wait_over_the_upper_half);
    RUN_TEST(test_wifi_retries_slow_down_after_ten_minutes);
    RUN_TEST(test_radio_restarts_after_a_day_without_contact_at_most_daily);
    RUN_TEST(test_pairing_ends_after_fifteen_minutes_only_with_an_old_network);
    return UNITY_END();
}
