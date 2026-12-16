#include <unity.h>

#include "gauge/core/ChartMath.h"

static const int64_t NOW = 1797444000;
void setUp() {}
void tearDown() {}

void test_x_spans_the_screen_with_now_in_the_middle() {
    TEST_ASSERT_EQUAL(120, xForTime(NOW, NOW));
    TEST_ASSERT_EQUAL(0, xForTime(NOW - HALF_WINDOW_S, NOW));
    TEST_ASSERT_EQUAL(240, xForTime(NOW + HALF_WINDOW_S, NOW));
    TEST_ASSERT_EQUAL(60, xForTime(NOW - 6 * 3600, NOW));
    TEST_ASSERT_EQUAL_INT64(NOW + 3600, timeForX(130, NOW));
    TEST_ASSERT_EQUAL_INT64(NOW - 3600, timeForX(110, NOW));
}

void test_y_puts_high_water_on_top() {
    TEST_ASSERT_EQUAL(80, yForHeight(5.0f, -1.0f, 5.0f, 80, 160));
    TEST_ASSERT_EQUAL(160, yForHeight(-1.0f, -1.0f, 5.0f, 80, 160));
    TEST_ASSERT_EQUAL(120, yForHeight(2.0f, -1.0f, 5.0f, 80, 160));
    TEST_ASSERT_EQUAL(120, yForHeight(3.0f, 3.0f, 3.0f, 80, 160));
}

void test_visible_column_follows_the_round_glass() {
    TEST_ASSERT_EQUAL(120, visibleHalfHeight(120));
    TEST_ASSERT_EQUAL(0, visibleHalfHeight(0));
    TEST_ASSERT_EQUAL(0, visibleHalfHeight(240));
    TEST_ASSERT_EQUAL(47, visibleHalfHeight(10));
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_x_spans_the_screen_with_now_in_the_middle);
    RUN_TEST(test_y_puts_high_water_on_top);
    RUN_TEST(test_visible_column_follows_the_round_glass);
    return UNITY_END();
}
