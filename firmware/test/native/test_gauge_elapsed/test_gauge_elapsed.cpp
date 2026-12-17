#include <unity.h>

#include "gauge/core/ElapsedMs.h"

void setUp() {}
void tearDown() {}

void test_is_zero_until_restarted_or_updated() {
    ElapsedMs e;
    TEST_ASSERT_EQUAL_UINT32(0, e.ms());
}

void test_counts_from_restart() {
    ElapsedMs e;
    e.restart(5000);
    TEST_ASSERT_EQUAL_UINT32(0, e.ms());
    e.update(5020);
    TEST_ASSERT_EQUAL_UINT32(20, e.ms());
    e.update(35000);
    TEST_ASSERT_EQUAL_UINT32(30000, e.ms());
}

void test_keeps_counting_when_the_clock_wraps() {
    ElapsedMs e;
    e.restart(0xFFFFFF00u);
    e.update(0x100u);
    TEST_ASSERT_EQUAL_UINT32(0x200, e.ms());
}

// Otherwise the settings reminder would come back for 20 s after 49.7 days.
void test_stops_at_the_maximum_instead_of_wrapping() {
    ElapsedMs e;
    e.restart(1000);
    e.update(0x80000000u);
    e.update(0xFFFFFFFFu);
    e.update(999);  // 1 ms short of a whole turn of millis()
    TEST_ASSERT_EQUAL_UINT32(0xFFFFFFFFu, e.ms());
    e.update(1500);
    TEST_ASSERT_EQUAL_UINT32(0xFFFFFFFFu, e.ms());
    e.update(0x90000000u);
    TEST_ASSERT_EQUAL_UINT32(0xFFFFFFFFu, e.ms());
}

void test_restart_begins_again_from_zero() {
    ElapsedMs e;
    e.restart(0);
    e.update(0xF0000000u);
    e.update(0x10000000u);
    e.restart(0x10000000u);
    TEST_ASSERT_EQUAL_UINT32(0, e.ms());
    e.update(0x10000007u);
    TEST_ASSERT_EQUAL_UINT32(7, e.ms());
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_is_zero_until_restarted_or_updated);
    RUN_TEST(test_counts_from_restart);
    RUN_TEST(test_keeps_counting_when_the_clock_wraps);
    RUN_TEST(test_stops_at_the_maximum_instead_of_wrapping);
    RUN_TEST(test_restart_begins_again_from_zero);
    return UNITY_END();
}
