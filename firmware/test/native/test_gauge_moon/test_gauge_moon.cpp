#include <unity.h>

#include "gauge/core/Moon.h"

void setUp() {}
void tearDown() {}

static MoonNow made(double fraction, double phase) {
    MoonNow m;
    m.fraction = fraction;
    m.phase = phase;
    m.distanceKm = 384400;
    return m;
}

void test_distances_match_the_published_table() {
    // Same values the website's moon tests check (UTC unix seconds).
    TEST_ASSERT_FLOAT_WITHIN(300, 405619, moonAt(1794592200).distanceKm);  // 2026-11-13T17:50Z
    TEST_ASSERT_FLOAT_WITHIN(300, 359348, moonAt(1795640280).distanceKm);  // 2026-11-25T20:58Z
    TEST_ASSERT_FLOAT_WITHIN(300, 406421, moonAt(1796971560).distanceKm);  // 2026-12-11T06:46Z
    TEST_ASSERT_FLOAT_WITHIN(300, 356650, moonAt(1798101000).distanceKm);  // 2026-12-24T08:30Z
    TEST_ASSERT_FLOAT_WITHIN(300, 406610, moonAt(1799309400).distanceKm);  // 2027-01-07T08:10Z
    TEST_ASSERT_FLOAT_WITHIN(300, 357285, moonAt(1800568140).distanceKm);  // 2027-01-21T21:49Z
}

void test_phases_match_usno() {
    TEST_ASSERT_TRUE(moonAt(1796777520).fraction < 0.01);  // new, 2026-12-09T00:52Z
    MoonNow fq = moonAt(1797486120);                       // first quarter, 12-17T05:42Z
    TEST_ASSERT_FLOAT_WITHIN(0.02, 0.5, fq.fraction);
    TEST_ASSERT_FLOAT_WITHIN(0.01, 0.25, fq.phase);
    MoonNow full = moonAt(1798075680);  // full, 12-24T01:28Z
    TEST_ASSERT_TRUE(full.fraction > 0.99);
    TEST_ASSERT_FLOAT_WITHIN(0.01, 0.5, full.phase);
    TEST_ASSERT_FLOAT_WITHIN(0.01, 0.75, moonAt(1798657140).phase);  // last quarter, 12-30T18:59Z
}

void test_ranges_hold_for_a_month() {
    const int64_t start = 1796083200;  // 2026-12-01T00:00Z
    for (int i = 0; i < 31 * 4; i++) {
        MoonNow m = moonAt(start + int64_t(i) * 6 * 3600);
        TEST_ASSERT_TRUE(m.phase >= 0.0 && m.phase < 1.0);
        TEST_ASSERT_TRUE(m.fraction >= 0.0 && m.fraction <= 1.0);
    }
}

void test_waxing_is_lit_on_the_right() {
    MoonNow m = made(0.5, 0.25);
    TEST_ASSERT_EQUAL_FLOAT(1, moonLight(48, 0, 96, m, false));
    TEST_ASSERT_EQUAL_FLOAT(0, moonLight(-48, 0, 96, m, false));
    TEST_ASSERT_EQUAL_FLOAT(0, moonLight(48, 0, 96, m, true));
    TEST_ASSERT_EQUAL_FLOAT(1, moonLight(-48, 0, 96, m, true));
}

void test_waning_is_lit_on_the_left() {
    MoonNow m = made(0.5, 0.75);
    TEST_ASSERT_EQUAL_FLOAT(0, moonLight(48, 0, 96, m, false));
    TEST_ASSERT_EQUAL_FLOAT(1, moonLight(-48, 0, 96, m, false));
    TEST_ASSERT_EQUAL_FLOAT(1, moonLight(48, 0, 96, m, true));
    TEST_ASSERT_EQUAL_FLOAT(0, moonLight(-48, 0, 96, m, true));
}

void test_crescent_and_gibbous_terminators() {
    MoonNow crescent = made(0.25, 0.1);
    TEST_ASSERT_EQUAL_FLOAT(1, moonLight(72, 0, 96, crescent, false));
    TEST_ASSERT_EQUAL_FLOAT(0, moonLight(24, 0, 96, crescent, false));
    MoonNow gibbous = made(0.75, 0.4);
    TEST_ASSERT_EQUAL_FLOAT(1, moonLight(-24, 0, 96, gibbous, false));
    TEST_ASSERT_EQUAL_FLOAT(0, moonLight(-72, 0, 96, gibbous, false));
}

void test_new_is_dark_and_full_is_lit() {
    TEST_ASSERT_EQUAL_FLOAT(0, moonLight(0, 0, 96, made(0.0, 0.0), false));
    TEST_ASSERT_EQUAL_FLOAT(1, moonLight(0, 0, 96, made(1.0, 0.5), false));
}

void test_disc_edge_is_smooth() {
    TEST_ASSERT_EQUAL_FLOAT(1, discCoverage(0, 0, 96));
    TEST_ASSERT_EQUAL_FLOAT(0, discCoverage(97, 0, 96));
    float edge = discCoverage(96, 0, 96);
    TEST_ASSERT_TRUE(edge > 0 && edge < 1);
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_distances_match_the_published_table);
    RUN_TEST(test_phases_match_usno);
    RUN_TEST(test_ranges_hold_for_a_month);
    RUN_TEST(test_waxing_is_lit_on_the_right);
    RUN_TEST(test_waning_is_lit_on_the_left);
    RUN_TEST(test_crescent_and_gibbous_terminators);
    RUN_TEST(test_new_is_dark_and_full_is_lit);
    RUN_TEST(test_disc_edge_is_smooth);
    return UNITY_END();
}
