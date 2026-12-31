#include <unity.h>

#include <cstring>

#include "gauge/core/RtcTime.h"

// Wednesday 2026-12-16 09:00:00 UTC.
static const int64_t DEC_16 = 1797411600;
static const uint8_t DEC_16_REGS[7] = {0x00, 0x00, 0x09, 0x04, 0x16, 0x12, 0x26};

void setUp() {}
void tearDown() {}

static void assertRoundTrip(int64_t t) {
    uint8_t regs[7];
    rtcEncode(t, regs);
    int64_t got = 0;
    TEST_ASSERT_TRUE(rtcDecode(regs, 0, got));
    TEST_ASSERT_EQUAL_INT64(t, got);
}

// A good time with one register changed.
static bool decodesWith(int reg, uint8_t value) {
    uint8_t regs[7];
    memcpy(regs, DEC_16_REGS, sizeof regs);
    regs[reg] = value;
    int64_t got = 123;
    bool ok = rtcDecode(regs, 0, got);
    if (!ok) TEST_ASSERT_EQUAL_INT64(123, got);  // left alone
    return ok;
}

void test_encodes_each_register() {
    uint8_t regs[7];
    rtcEncode(DEC_16, regs);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(DEC_16_REGS, regs, 7);
}

void test_sunday_is_day_1_and_saturday_day_7() {
    uint8_t regs[7];
    rtcEncode(DEC_16 + 3 * 86400, regs);
    TEST_ASSERT_EQUAL_HEX8(0x07, regs[3]);
    rtcEncode(DEC_16 + 4 * 86400, regs);
    TEST_ASSERT_EQUAL_HEX8(0x01, regs[3]);
}

void test_round_trips() {
    assertRoundTrip(DEC_16);
    assertRoundTrip(1835481599);  // 2028-02-29T23:59:59Z
    assertRoundTrip(4102444799);  // 2099-12-31T23:59:59Z
}

void test_rejects_a_module_that_lost_power() {
    int64_t got = 0;
    TEST_ASSERT_FALSE(rtcDecode(DEC_16_REGS, 0x80, got));
}

void test_ignores_the_other_status_bits() {
    int64_t got = 0;
    TEST_ASSERT_TRUE(rtcDecode(DEC_16_REGS, 0x08, got));
    TEST_ASSERT_EQUAL_INT64(DEC_16, got);
}

void test_rejects_all_ones_and_all_zeros() {
    uint8_t regs[7];
    int64_t got = 0;
    memset(regs, 0xFF, sizeof regs);
    TEST_ASSERT_FALSE(rtcDecode(regs, 0, got));
    memset(regs, 0x00, sizeof regs);
    TEST_ASSERT_FALSE(rtcDecode(regs, 0, got));
}

void test_rejects_digits_that_are_not_bcd() {
    // All but 0xA0 would be in range if read as tens * 10 + units.
    TEST_ASSERT_FALSE(decodesWith(0, 0x0A));
    TEST_ASSERT_FALSE(decodesWith(1, 0x1F));
    TEST_ASSERT_FALSE(decodesWith(2, 0x0C));
    TEST_ASSERT_FALSE(decodesWith(4, 0x1A));
    TEST_ASSERT_FALSE(decodesWith(5, 0x0B));
    TEST_ASSERT_FALSE(decodesWith(6, 0x2A));
    TEST_ASSERT_FALSE(decodesWith(6, 0xA0));
}

void test_rejects_fields_out_of_range() {
    TEST_ASSERT_FALSE(decodesWith(0, 0x60));
    TEST_ASSERT_FALSE(decodesWith(1, 0x60));
    TEST_ASSERT_FALSE(decodesWith(2, 0x24));
    TEST_ASSERT_FALSE(decodesWith(3, 0x00));
    TEST_ASSERT_FALSE(decodesWith(3, 0x08));
    TEST_ASSERT_FALSE(decodesWith(4, 0x00));
    TEST_ASSERT_FALSE(decodesWith(4, 0x32));
    TEST_ASSERT_FALSE(decodesWith(5, 0x00));
    TEST_ASSERT_FALSE(decodesWith(5, 0x13));
}

void test_rejects_a_date_the_month_does_not_have() {
    TEST_ASSERT_TRUE(decodesWith(4, 0x31));  // December
    uint8_t regs[7] = {0x00, 0x00, 0x09, 0x04, 0x29, 0x02, 0x27};
    int64_t got = 0;
    TEST_ASSERT_FALSE(rtcDecode(regs, 0, got));  // 2027 has no February 29
}

void test_rejects_12_hour_mode_and_the_century_bit() {
    TEST_ASSERT_FALSE(decodesWith(2, 0x49));
    TEST_ASSERT_FALSE(decodesWith(5, 0x92));
}

void test_rejects_a_time_that_is_not_after_2023() {
    uint8_t regs[7];
    int64_t got = 0;
    rtcEncode(1700000000, regs);
    TEST_ASSERT_FALSE(rtcDecode(regs, 0, got));
    assertRoundTrip(1700000001);
}

int main(int, char**) {
    UNITY_BEGIN();
    RUN_TEST(test_encodes_each_register);
    RUN_TEST(test_sunday_is_day_1_and_saturday_day_7);
    RUN_TEST(test_round_trips);
    RUN_TEST(test_rejects_a_module_that_lost_power);
    RUN_TEST(test_ignores_the_other_status_bits);
    RUN_TEST(test_rejects_all_ones_and_all_zeros);
    RUN_TEST(test_rejects_digits_that_are_not_bcd);
    RUN_TEST(test_rejects_fields_out_of_range);
    RUN_TEST(test_rejects_a_date_the_month_does_not_have);
    RUN_TEST(test_rejects_12_hour_mode_and_the_century_bit);
    RUN_TEST(test_rejects_a_time_that_is_not_after_2023);
    return UNITY_END();
}
