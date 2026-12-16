#include <unity.h>

#include "ChartMath.h"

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

void test_height_interpolates_and_rejects_times_outside_the_data() {
    TidePoint p[] = {{NOW, 1.0f}, {NOW + 360, 2.0f}, {NOW + 720, 4.0f}};
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 1.0f, heightAt(p, 3, NOW));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 1.5f, heightAt(p, 3, NOW + 180));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 3.0f, heightAt(p, 3, NOW + 540));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 4.0f, heightAt(p, 3, NOW + 720));
    TEST_ASSERT_TRUE(std::isnan(heightAt(p, 3, NOW - 1)));
    TEST_ASSERT_TRUE(std::isnan(heightAt(p, 3, NOW + 721)));
    TEST_ASSERT_TRUE(std::isnan(heightAt(p, 0, NOW)));
}

void test_next_turn_sets_the_direction() {
    TidePoint p[] = {{NOW - 360, 1.0f}, {NOW, 2.0f}};
    TideTurn turns[] = {{NOW - 100, 0.1f, false}, {NOW + 100, 4.0f, true}, {NOW + 900, 0.2f, false}};
    TEST_ASSERT_EQUAL(1, nextTurn(turns, 3, NOW));
    TEST_ASSERT_TRUE(isRising(p, 2, turns, 3, NOW));
    TEST_ASSERT_EQUAL(2, nextTurn(turns, 3, NOW + 100));
    TEST_ASSERT_FALSE(isRising(p, 2, turns, 3, NOW + 100));
    TEST_ASSERT_EQUAL(-1, nextTurn(turns, 3, NOW + 900));
    TEST_ASSERT_TRUE(isRising(p, 2, turns, 0, NOW));
}

void test_window_coverage() {
    TidePoint p[] = {{NOW - HALF_WINDOW_S, 1.0f}, {NOW + HALF_WINDOW_S, 2.0f}};
    TEST_ASSERT_TRUE(coversWindow(p, 2, NOW));
    TEST_ASSERT_FALSE(coversWindow(p, 2, NOW + 1));
    TEST_ASSERT_FALSE(coversWindow(p, 2, NOW - 1));
    TEST_ASSERT_FALSE(coversWindow(p, 0, NOW));
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_x_spans_the_screen_with_now_in_the_middle);
    RUN_TEST(test_y_puts_high_water_on_top);
    RUN_TEST(test_visible_column_follows_the_round_glass);
    RUN_TEST(test_height_interpolates_and_rejects_times_outside_the_data);
    RUN_TEST(test_next_turn_sets_the_direction);
    RUN_TEST(test_window_coverage);
    return UNITY_END();
}
