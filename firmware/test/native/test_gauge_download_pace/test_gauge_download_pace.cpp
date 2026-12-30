#include <unity.h>

#include "gauge/core/DownloadPace.h"

void setUp() {}
void tearDown() {}

namespace {
const uint32_t MIN = 60000;

// How long `pace` holds back the next download after one that ended at `endedAt`.
uint32_t waitAfter(const DownloadPace& pace, uint32_t endedAt) {
    uint32_t wait = 0;
    while (!pace.ready(endedAt + wait)) wait += 500;
    return wait;
}
}  // namespace

void test_the_first_download_does_not_wait() {
    DownloadPace pace;
    TEST_ASSERT_TRUE(pace.ready(0));
    TEST_ASSERT_TRUE(pace.ready(10000));
    TEST_ASSERT_EQUAL_UINT32(0, pace.failures());
}

void test_five_seconds_between_good_downloads() {
    DownloadPace pace;
    pace.ended(true, 20000, 0);
    TEST_ASSERT_FALSE(pace.ready(24999));
    TEST_ASSERT_TRUE(pace.ready(25000));
}

void test_waits_longer_after_each_failure() {
    DownloadPace pace;
    pace.ended(false, 1000, 0);
    TEST_ASSERT_EQUAL_UINT32(1, pace.failures());
    TEST_ASSERT_EQUAL_UINT32(MIN / 2, waitAfter(pace, 1000));
    pace.ended(false, 1000, 0);
    TEST_ASSERT_EQUAL_UINT32(2, pace.failures());
    TEST_ASSERT_EQUAL_UINT32(MIN, waitAfter(pace, 1000));
}

void test_a_good_download_ends_the_long_wait() {
    DownloadPace pace;
    for (int i = 0; i < 5; i++) pace.ended(false, 1000, 0);
    pace.ended(true, 2000, 0);
    TEST_ASSERT_EQUAL_UINT32(0, pace.failures());
    TEST_ASSERT_EQUAL_UINT32(5000, waitAfter(pace, 2000));
}

// A new station must not wait an hour because the old one had no tides.
void test_forgetting_failures_leaves_only_the_pause() {
    DownloadPace pace;
    for (int i = 0; i < 9; i++) pace.ended(false, 1000, 0);
    pace.forgetFailures();
    TEST_ASSERT_EQUAL_UINT32(0, pace.failures());
    TEST_ASSERT_EQUAL_UINT32(5000, waitAfter(pace, 1000));
}

void test_forgetting_before_any_download_does_not_add_a_wait() {
    DownloadPace pace;
    pace.forgetFailures();
    TEST_ASSERT_TRUE(pace.ready(100));
}

void test_waits_across_the_millis_wrap() {
    DownloadPace pace;
    pace.ended(true, 0xFFFFFFFFu - 999, 0);
    TEST_ASSERT_FALSE(pace.ready(3999));
    TEST_ASSERT_TRUE(pace.ready(4000));
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_the_first_download_does_not_wait);
    RUN_TEST(test_five_seconds_between_good_downloads);
    RUN_TEST(test_waits_longer_after_each_failure);
    RUN_TEST(test_a_good_download_ends_the_long_wait);
    RUN_TEST(test_forgetting_failures_leaves_only_the_pause);
    RUN_TEST(test_forgetting_before_any_download_does_not_add_a_wait);
    RUN_TEST(test_waits_across_the_millis_wrap);
    return UNITY_END();
}
