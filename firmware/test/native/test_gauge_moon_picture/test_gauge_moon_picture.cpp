#include <unity.h>

#include "gauge/core/MoonPicture.h"

void setUp() {}
void tearDown() {}

static const uint32_t BG = 0x15171B, DARK = 0x2A2C31, LIT = 0xEFE9DA;

static MoonNow moon(double fraction, double phase, double km) {
    MoonNow m;
    m.fraction = fraction;
    m.phase = phase;
    m.distanceKm = km;
    return m;
}

static int red(uint32_t c) { return c >> 16; }
static int blue(uint32_t c) { return c & 0xFF; }

void test_new_moon_is_a_dark_disc_and_full_moon_a_lit_one() {
    TEST_ASSERT_EQUAL_HEX32(DARK, moonPixel(0, 0, moon(0, 0, 400000), false));
    TEST_ASSERT_EQUAL_HEX32(LIT, moonPixel(0, 0, moon(1, 0.5, 400000), false));
}

void test_first_quarter_is_lit_on_the_right_and_mirrored_in_the_south() {
    MoonNow m = moon(0.5, 0.25, 400000);
    TEST_ASSERT_EQUAL_HEX32(LIT, moonPixel(50, 0, m, false));
    TEST_ASSERT_EQUAL_HEX32(DARK, moonPixel(-50, 0, m, false));
    TEST_ASSERT_EQUAL_HEX32(DARK, moonPixel(50, 0, m, true));
    TEST_ASSERT_EQUAL_HEX32(LIT, moonPixel(-50, 0, m, true));
}

void test_disc_is_192_px_across() {
    MoonNow m = moon(1, 0.5, 400000);
    TEST_ASSERT_EQUAL_HEX32(LIT, moonPixel(95.5f, 0, m, false));
    TEST_ASSERT_TRUE(red(moonPixel(97, 0, m, false)) < 100);
}

// Halfway from the disc to the glass the glow is at half strength.
void test_near_moon_has_an_amber_glow() {
    uint32_t c = moonPixel(108, 0, moon(1, 0.5, 364999), false);
    TEST_ASSERT_INT_WITHIN(1, 0x15 + (int)(0.375 * (0xFF - 0x15)), red(c));
    TEST_ASSERT_INT_WITHIN(1, 0x1B + (int)(0.375 * (0x46 - 0x1B)), blue(c));
}

void test_other_moons_have_a_faint_warm_white_glow() {
    uint32_t c = moonPixel(0, -108, moon(1, 0.5, 365000), false);
    TEST_ASSERT_INT_WITHIN(1, 0x15 + (int)(0.09 * (0xEF - 0x15)), red(c));
    TEST_ASSERT_INT_WITHIN(1, 0x1B + (int)(0.09 * (0xDA - 0x1B)), blue(c));
}

void test_glow_fades_out_at_the_glass_edge() {
    TEST_ASSERT_EQUAL_HEX32(BG, moonPixel(120, 0, moon(1, 0.5, 360000), false));
    TEST_ASSERT_EQUAL_HEX32(BG, moonPixel(119, 119, moon(1, 0.5, 360000), false));
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_new_moon_is_a_dark_disc_and_full_moon_a_lit_one);
    RUN_TEST(test_first_quarter_is_lit_on_the_right_and_mirrored_in_the_south);
    RUN_TEST(test_disc_is_192_px_across);
    RUN_TEST(test_near_moon_has_an_amber_glow);
    RUN_TEST(test_other_moons_have_a_faint_warm_white_glow);
    RUN_TEST(test_glow_fades_out_at_the_glass_edge);
    return UNITY_END();
}
