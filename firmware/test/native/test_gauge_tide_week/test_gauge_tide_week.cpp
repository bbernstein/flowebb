#include <unity.h>

#include <cmath>
#include <string>
#include <vector>

#include "gauge/core/TideWeek.h"

// The week holding 2026-12-16.
static const int32_t W = 2971;
static const int64_t START = (int64_t)W * WEEK_S;
static const int32_t EST = -18000;
static const int32_t EDT = -14400;

void setUp() {}
void tearDown() {}

static float wave(int64_t t) { return 3.0f * (float)sin(t / 7000.0); }

// A point every 6 minutes from 2 hours before the week to 2 hours after.
static TideSeries series(int32_t week, const char* station = "9414290") {
    TideSeries s;
    s.stationId = station;
    s.fetchedAt = (int64_t)week * WEEK_S - 1000;
    const int64_t start = (int64_t)week * WEEK_S;
    for (int64_t t = start - 7200; t <= start + WEEK_S + 7200; t += 360) s.points.push_back({t, wave(t), EST});
    return s;
}

static TideWeek weekOfSeries(const TideSeries& s, int32_t week) {
    TideWeek w;
    TEST_ASSERT_TRUE(weekFromSeries(s, week, w));
    return w;
}

static bool decode(const std::string& bytes, TideWeek& out) {
    return decodeWeek(reinterpret_cast<const uint8_t*>(bytes.data()), bytes.size(), out);
}

static TideWeek roundTrip(const TideWeek& w) {
    TideWeek out;
    TEST_ASSERT_TRUE(decode(encodeWeek(w), out));
    return out;
}

void test_week_of() {
    TEST_ASSERT_EQUAL_INT32(0, weekOf(0));
    TEST_ASSERT_EQUAL_INT32(0, weekOf(604799));
    TEST_ASSERT_EQUAL_INT32(1, weekOf(604800));
    TEST_ASSERT_EQUAL_INT32(-1, weekOf(-1));
    TEST_ASSERT_EQUAL_INT32(-1, weekOf(-604800));
}

void test_round_trip() {
    TideSeries s = series(W);
    s.turns = {{START - 100, 1.0f, true, EST},
               {START + 100, -1.25f, false, EST},
               {START + 30000, 4.5f, true, EST},
               {START + WEEK_S, 2.0f, true, EST}};
    const TideWeek w = roundTrip(weekOfSeries(s, W));
    TEST_ASSERT_EQUAL_INT32(W, w.week);
    TEST_ASSERT_EQUAL(WEEK_SLOTS, (int)w.heights.size());
    TEST_ASSERT_TRUE(w.complete());

    const TideSeries back = seriesFromWeeks({w}, START, START + WEEK_S - 1);
    TEST_ASSERT_EQUAL_STRING("9414290", back.stationId.c_str());
    TEST_ASSERT_EQUAL_INT64(s.fetchedAt, back.fetchedAt);
    TEST_ASSERT_EQUAL(WEEK_SLOTS, (int)back.points.size());
    for (const TidePoint& p : s.points) {
        if (weekOf(p.time) != W) continue;
        TEST_ASSERT_FLOAT_WITHIN(0.0051f, p.height, heightAt(back, p.time));
    }
    // Only the turns inside the week are kept.
    TEST_ASSERT_EQUAL(2, (int)back.turns.size());
    TEST_ASSERT_EQUAL_INT64(START + 100, back.turns[0].time);
    TEST_ASSERT_FALSE(back.turns[0].high);
    TEST_ASSERT_FLOAT_WITHIN(0.0051f, -1.25f, back.turns[0].height);
    TEST_ASSERT_EQUAL_INT32(EST, back.turns[0].offset);
    TEST_ASSERT_EQUAL_INT64(START + 30000, back.turns[1].time);
    TEST_ASSERT_TRUE(back.turns[1].high);
    TEST_ASSERT_FLOAT_WITHIN(0.0051f, 4.5f, back.turns[1].height);

    TideWeek none;
    TEST_ASSERT_FALSE(weekFromSeries(s, W + 5, none));
    TEST_ASSERT_FALSE(weekFromSeries(TideSeries(), W, none));
}

void test_encoded_size_fits_one_flash_block() {
    TideSeries s = series(W);
    for (int i = 0; i < 28; i++) s.turns.push_back({START + i * 21600, 1.0f, i % 2 == 0, EST});
    const TideWeek w = weekOfSeries(s, W);
    TEST_ASSERT_EQUAL(28, (int)w.turns.size());
    TEST_ASSERT_TRUE(encodeWeek(w).size() < 4096);
}

void test_clock_change_inside_the_week() {
    const int64_t change = START + 700 * 360;
    TideSeries s = series(W);
    for (TidePoint& p : s.points) p.offset = p.time < change ? EST : EDT;
    s.turns = {{change - 1, 1.0f, true, EST}, {change, 0.0f, false, EDT}};
    const TideWeek w = roundTrip(weekOfSeries(s, W));
    TEST_ASSERT_EQUAL(700, (int)w.offsetChangeSlot);
    const TideSeries back = seriesFromWeeks({w}, START, START + WEEK_S);
    TEST_ASSERT_EQUAL_INT32(EST, offsetAt(back, change - 360, 0));
    TEST_ASSERT_EQUAL_INT32(EDT, offsetAt(back, change + 360, 0));
    TEST_ASSERT_EQUAL_INT32(EST, back.turns[0].offset);
    TEST_ASSERT_EQUAL_INT32(EDT, back.turns[1].offset);
}

void test_hole_stays_a_hole() {
    const int64_t from = START + 2 * 86400, to = from + 86400;
    TideSeries s;
    s.stationId = "9414290";
    for (const TidePoint& p : series(W).points) {
        if (p.time < from || p.time >= to) s.points.push_back(p);
    }
    const TideWeek w = roundTrip(weekOfSeries(s, W));
    TEST_ASSERT_FALSE(w.complete());
    const TideSeries back = seriesFromWeeks({w}, START, START + WEEK_S);
    TEST_ASSERT_TRUE(std::isnan(heightAt(back, from)));
    TEST_ASSERT_TRUE(std::isnan(heightAt(back, from + 43200)));
    TEST_ASSERT_FALSE(std::isnan(heightAt(back, from - 360)));
    TEST_ASSERT_FALSE(std::isnan(heightAt(back, to)));

    // A wild height is clamped, never mistaken for a hole.
    s.points = {{START, -500.0f, EST}, {START + 360, 500.0f, EST}};
    const TideWeek wild = weekOfSeries(s, W);
    TEST_ASSERT_EQUAL_INT16(-32767, wild.heights[0]);
    TEST_ASSERT_EQUAL_INT16(32767, wild.heights[1]);
}

void test_damaged_bytes_are_refused() {
    TideSeries s = series(W);
    s.turns = {{START + 100, 1.0f, true, EST}};
    const std::string good = encodeWeek(weekOfSeries(s, W));
    TideWeek out;
    out.stationId = "keep";
    for (size_t n = 0; n < good.size(); n++) TEST_ASSERT_FALSE(decode(good.substr(0, n), out));
    for (size_t i = 0; i < good.size(); i++) {
        std::string bad = good;
        bad[i] = (char)(bad[i] ^ 0x01);
        TEST_ASSERT_FALSE(decode(bad, out));
    }
    TEST_ASSERT_FALSE(decode(good + '\0', out));
    TEST_ASSERT_EQUAL_STRING("keep", out.stationId.c_str());
}

// The CRC-32 the record ends with, written out again so the test checks it.
static std::string sealed(std::string body) {
    uint32_t crc = 0xFFFFFFFFu;
    for (char c : body) {
        crc ^= (uint8_t)c;
        for (int i = 0; i < 8; i++) crc = (crc >> 1) ^ ((crc & 1) ? 0xEDB88320u : 0);
    }
    crc = ~crc;
    for (int i = 0; i < 4; i++) body += (char)((crc >> (8 * i)) & 0xFF);
    return body;
}

// A good checksum does not make a wrong layout safe to read.
void test_bad_layout_with_a_good_checksum_is_refused() {
    TideSeries s = series(W);
    s.turns = {{START + 100, 1.0f, true, EST}};
    const std::string good = encodeWeek(weekOfSeries(s, W));
    const std::string body = good.substr(0, good.size() - 4);
    TEST_ASSERT_TRUE(sealed(body) == good);

    // Magic, ID length, ID, week, fetchedAt, two offsets, change slot.
    const size_t slotCountAt = 4 + 2 + 7 + 4 + 8 + 4 + 4 + 2;
    const size_t turnCountAt = slotCountAt + 2 + 2 * WEEK_SLOTS;
    TideWeek out;
    out.stationId = "keep";
    TEST_ASSERT_FALSE(decode(sealed("FEW2" + body.substr(4)), out));
    TEST_ASSERT_FALSE(decode(sealed(body + '\0'), out));
    const size_t counts[] = {4, slotCountAt, turnCountAt};
    for (size_t at : counts) {
        std::string bad = body;
        bad[at] = (char)0xFF;
        bad[at + 1] = (char)0xFF;
        TEST_ASSERT_FALSE(decode(sealed(bad), out));
    }
    for (size_t n = 0; n < body.size(); n++) TEST_ASSERT_FALSE(decode(sealed(body.substr(0, n)), out));
    TEST_ASSERT_EQUAL_STRING("keep", out.stationId.c_str());
}

void test_two_weeks_join() {
    const int64_t edge = START + WEEK_S;
    TideSeries first = series(W), second = series(W + 1);
    first.turns = {{edge - 1000, 1.0f, true, EST}};
    second.turns = {{edge + 1000, 0.0f, false, EST}};
    const std::vector<TideWeek> weeks = {weekOfSeries(second, W + 1), weekOfSeries(first, W)};
    const TideSeries s = seriesFromWeeks(weeks, edge - 3 * 3600, edge + 3 * 3600);
    for (int64_t t = edge - 3 * 3600; t <= edge + 3 * 3600; t += 60) TEST_ASSERT_FALSE(std::isnan(heightAt(s, t)));
    TEST_ASSERT_EQUAL_INT64(edge - 3 * 3600, s.points.front().time);
    TEST_ASSERT_EQUAL_INT64(edge + 3 * 3600, s.points.back().time);
    for (size_t i = 1; i < s.points.size(); i++) TEST_ASSERT_TRUE(s.points[i - 1].time < s.points[i].time);
    TEST_ASSERT_EQUAL(2, (int)s.turns.size());
    TEST_ASSERT_EQUAL_INT64(edge - 1000, s.turns[0].time);
    TEST_ASSERT_EQUAL_INT64(edge + 1000, s.turns[1].time);
    TEST_ASSERT_EQUAL_INT64(second.fetchedAt, s.fetchedAt);
    // Turns outside [from, to] are left out too.
    TEST_ASSERT_EQUAL(0, (int)seriesFromWeeks(weeks, edge - 500, edge + 500).turns.size());
}

void test_other_stations_week_is_left_out() {
    const std::vector<TideWeek> weeks = {weekOfSeries(series(W), W),
                                         weekOfSeries(series(W + 1, "8454000"), W + 1)};
    const TideSeries s = seriesFromWeeks(weeks, START, START + 2 * WEEK_S);
    TEST_ASSERT_EQUAL_STRING("9414290", s.stationId.c_str());
    TEST_ASSERT_EQUAL(WEEK_SLOTS, (int)s.points.size());
    TEST_ASSERT_EQUAL_INT64(weeks[0].fetchedAt, s.fetchedAt);
    TEST_ASSERT_TRUE(seriesFromWeeks({}, START, START + WEEK_S).points.empty());
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_week_of);
    RUN_TEST(test_round_trip);
    RUN_TEST(test_encoded_size_fits_one_flash_block);
    RUN_TEST(test_clock_change_inside_the_week);
    RUN_TEST(test_hole_stays_a_hole);
    RUN_TEST(test_damaged_bytes_are_refused);
    RUN_TEST(test_bad_layout_with_a_good_checksum_is_refused);
    RUN_TEST(test_two_weeks_join);
    RUN_TEST(test_other_stations_week_is_left_out);
    return UNITY_END();
}
