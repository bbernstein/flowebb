// Host-side unit tests for validating the saved numExtremes count before it
// is used to copy extremes out of Preferences (issue #19).
// Run from firmware/: pio test -e native

#include <unity.h>

#include <cmath>

#include "models/TideExtreme.h"

namespace {
const int kMax = 20;
}  // namespace

void setUp() {}
void tearDown() {}

void test_zero_with_empty_array_is_valid() {
    // An empty cache is valid; needsUpdate() then refetches.
    TEST_ASSERT_TRUE(isValidSavedExtremeCount(0, 0, kMax));
}

void test_count_within_array_is_valid() {
    TEST_ASSERT_TRUE(isValidSavedExtremeCount(3, 3, kMax));
}

void test_count_at_limit_is_valid() {
    TEST_ASSERT_TRUE(isValidSavedExtremeCount(20, 20, kMax));
}

void test_count_above_max_is_rejected_for_larger_build() {
    // Saved by a build with a larger MAX_EXTREMES: must not overrun extremes[].
    TEST_ASSERT_FALSE(isValidSavedExtremeCount(21, 25, kMax));
}

void test_count_exceeding_array_is_rejected() {
    // Partial write: the count says 5 but only 3 entries were saved.
    TEST_ASSERT_FALSE(isValidSavedExtremeCount(5, 3, kMax));
}

void test_negative_count_is_rejected() {
    TEST_ASSERT_FALSE(isValidSavedExtremeCount(-1, 3, kMax));
}

void test_fractional_count_is_rejected() {
    TEST_ASSERT_FALSE(isValidSavedExtremeCount(2.5, 3, kMax));
}

void test_nan_count_is_rejected() {
    TEST_ASSERT_FALSE(isValidSavedExtremeCount(NAN, 3, kMax));
}

void test_infinite_count_is_rejected() {
    TEST_ASSERT_FALSE(isValidSavedExtremeCount(INFINITY, 3, kMax));
}

void test_huge_count_is_rejected_without_int_cast() {
    // Must be rejected before any cast to int, which would be undefined.
    TEST_ASSERT_FALSE(isValidSavedExtremeCount(1e12, 20, kMax));
}

void test_negative_array_length_is_rejected() {
    TEST_ASSERT_FALSE(isValidSavedExtremeCount(0, -1, kMax));
}

void test_negative_max_extremes_is_rejected() {
    TEST_ASSERT_FALSE(isValidSavedExtremeCount(3, 3, -1));
}

void test_saved_epoch_zero_is_valid() { TEST_ASSERT_TRUE(isValidSavedEpoch(0)); }

void test_saved_epoch_slightly_negative_is_valid() {
    // An unknown extreme (0) is saved shifted by the zone offset.
    TEST_ASSERT_TRUE(isValidSavedEpoch(-14400));
}

void test_saved_epoch_typical_is_valid() {
    TEST_ASSERT_TRUE(isValidSavedEpoch(1795992240));
}

void test_saved_epoch_at_time_t_max_is_rejected() {
    TEST_ASSERT_FALSE(isValidSavedEpoch(2147483647));
}

void test_saved_epoch_below_headroom_is_rejected() {
    TEST_ASSERT_FALSE(isValidSavedEpoch(-86401));
}

void test_saved_epoch_nan_is_rejected() { TEST_ASSERT_FALSE(isValidSavedEpoch(NAN)); }

void test_saved_epoch_infinity_is_rejected() {
    TEST_ASSERT_FALSE(isValidSavedEpoch(INFINITY));
}

void test_saved_epoch_negative_infinity_is_rejected() {
    TEST_ASSERT_FALSE(isValidSavedEpoch(-INFINITY));
}

int main(int, char**) {
    UNITY_BEGIN();
    RUN_TEST(test_zero_with_empty_array_is_valid);
    RUN_TEST(test_count_within_array_is_valid);
    RUN_TEST(test_count_at_limit_is_valid);
    RUN_TEST(test_count_above_max_is_rejected_for_larger_build);
    RUN_TEST(test_count_exceeding_array_is_rejected);
    RUN_TEST(test_negative_count_is_rejected);
    RUN_TEST(test_fractional_count_is_rejected);
    RUN_TEST(test_nan_count_is_rejected);
    RUN_TEST(test_infinite_count_is_rejected);
    RUN_TEST(test_huge_count_is_rejected_without_int_cast);
    RUN_TEST(test_negative_array_length_is_rejected);
    RUN_TEST(test_negative_max_extremes_is_rejected);
    RUN_TEST(test_saved_epoch_zero_is_valid);
    RUN_TEST(test_saved_epoch_slightly_negative_is_valid);
    RUN_TEST(test_saved_epoch_typical_is_valid);
    RUN_TEST(test_saved_epoch_at_time_t_max_is_rejected);
    RUN_TEST(test_saved_epoch_below_headroom_is_rejected);
    RUN_TEST(test_saved_epoch_nan_is_rejected);
    RUN_TEST(test_saved_epoch_infinity_is_rejected);
    RUN_TEST(test_saved_epoch_negative_infinity_is_rejected);
    return UNITY_END();
}
