#include <unity.h>

#include <algorithm>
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

// Tides that rise and fall as a sine, with every high and low. `phase` is where
// in the sine the week starts, and `amp` is half the range.
struct Sine {
    double period, amp, phase;
};
static const double PI_ = 3.14159265358979;
static const double TWICE_DAILY = 44712, ONCE_DAILY = 89424;

static TideSeries sineSeries(const Sine& c) {
    TideSeries s = series(W);
    for (TidePoint& p : s.points)
        p.height = (float)(c.amp * sin(2 * PI_ * (double)(p.time - START) / c.period + c.phase));
    for (int k = -5; k < 40; k++) {
        const double at = (PI_ / 2 + k * PI_ - c.phase) / (2 * PI_) * c.period;
        const bool high = k % 2 == 0;
        // The API gives turns to the minute.
        s.turns.push_back({START + (int64_t)std::lround(at / 60) * 60, (float)(high ? c.amp : -c.amp), high, EST});
    }
    return s;
}

static TideWeek sineWeek(const Sine& c) { return weekOfSeries(sineSeries(c), W); }

// The height at `at` as the backend makes it from highs and lows, for stations
// without 6-minute heights (interpolateExtremes in backend/internal/tide/service.go).
static double backendHeight(const std::vector<TideTurn>& turns, int64_t at) {
    size_t i = 2;
    while (turns[i].time < at) i++;
    const TideTurn &before = turns[i - 2], &a = turns[i - 1], &b = turns[i], &after = turns[i + 1];
    const double gap = (double)(b.time - a.time), t = (at - a.time) / gap;
    const double slopeA = (b.height - before.height) / (double)(b.time - before.time);
    const double slopeB = (after.height - a.height) / (double)(after.time - a.time);
    return (2 * t * t * t - 3 * t * t + 1) * a.height + (t * t * t - 2 * t * t + t) * slopeA * gap +
           (3 * t * t - 2 * t * t * t) * b.height + (t * t * t - t * t) * slopeB * gap;
}

// Two highs and two lows a day, all different, with the heights the backend
// makes from them. Its curve goes a little past some of the turns.
static TideWeek unequalWeek() {
    const float heights[] = {8, 6, 7, -1};
    TideSeries s = series(W);
    for (int k = -4; k < 36; k++)
        s.turns.push_back({START + 3600 + k * 22320, heights[(k + 4) % 4], k % 2 == 0, EST});
    for (TidePoint& p : s.points) p.height = (float)backendHeight(s.turns, p.time);
    return weekOfSeries(s, W);
}

// The furthest the water goes the wrong way between two turns, in feet.
static double worstWrongWay(const TideWeek& w) {
    double worst = 0;
    for (size_t k = 0; k + 1 < w.turns.size(); k++) {
        double rise = 0, fall = 0;
        for (uint32_t i = 0; i < WEEK_SLOTS; i++) {
            for (uint32_t j = i; j < WEEK_SLOTS && j * 360 < w.turns[k + 1].second; j++) {
                if (i * 360 < w.turns[k].second) break;
                rise = std::max(rise, (w.heights[j] - w.heights[i]) / 100.0);
                fall = std::max(fall, (w.heights[i] - w.heights[j]) / 100.0);
            }
        }
        worst = std::max(worst, std::min(rise, fall));
    }
    return worst;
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
    const TideSeries whole = sineSeries({TWICE_DAILY, 3, 0});
    TideSeries s;
    s.stationId = "9414290";
    s.turns = whole.turns;  // so that only the hole makes it incomplete
    for (const TidePoint& p : whole.points) {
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

void test_a_week_with_every_turn_is_complete() {
    const TideWeek w = sineWeek({TWICE_DAILY, 3, 0});
    TEST_ASSERT_EQUAL(27, (int)w.turns.size());
    TEST_ASSERT_TRUE(w.complete());
    TEST_ASSERT_TRUE(roundTrip(w).complete());
    TEST_ASSERT_TRUE(sineWeek({ONCE_DAILY, 1, 1}).complete());
}

void test_missing_turns_make_a_week_incomplete() {
    const TideWeek whole = sineWeek({TWICE_DAILY, 3, 0});

    // Any single one but the first and last, which have their own test.
    for (size_t i = 1; i + 1 < whole.turns.size(); i++) {
        TideWeek w = whole;
        w.turns.erase(w.turns.begin() + i);
        TEST_ASSERT_FALSE(w.complete());
    }

    TideWeek day = whole;
    day.turns.clear();
    for (const WeekTurn& t : whole.turns) {
        if (t.second / 86400 != 3) day.turns.push_back(t);
    }
    TEST_ASSERT_TRUE(day.turns.size() <= whole.turns.size() - 3);
    TEST_ASSERT_FALSE(day.complete());

    TideWeek none = whole;
    none.turns.clear();
    TEST_ASSERT_FALSE(none.complete());
}

void test_a_missing_first_or_last_turn_counts_when_the_swing_is_over_the_limit() {
    // How far the first turn is from the week's start, and the last from its end,
    // in radians of the sine. The swing between them is 3 * (1 - cos(part)).
    const double nearTurn = 0.5;  // 0.37 ft
    const double farTurn = 0.6;   // 0.52 ft; 0.44 at the last slot, 6 minutes before the end
    const double endPhase = 2 * PI_ * WEEK_S / TWICE_DAILY;
    const double parts[] = {nearTurn, farTurn};
    for (double part : parts) {
        TideWeek first = sineWeek({TWICE_DAILY, 3, PI_ / 2 - part});
        TEST_ASSERT_TRUE(first.complete());
        first.turns.erase(first.turns.begin());
        TEST_ASSERT_EQUAL(part == nearTurn, first.complete());

        TideWeek last = sineWeek({TWICE_DAILY, 3, fmod(PI_ / 2 + part - endPhase, 2 * PI_)});
        TEST_ASSERT_TRUE(last.complete());
        last.turns.pop_back();
        TEST_ASSERT_EQUAL(part == nearTurn, last.complete());
    }
}

void test_an_almost_flat_tide_needs_no_turns() {
    TideWeek w = sineWeek({TWICE_DAILY, 0.19, 0});  // 0.38 ft from low to high
    w.turns.clear();
    TEST_ASSERT_TRUE(w.complete());
    TideWeek more = sineWeek({TWICE_DAILY, 0.21, 0});  // 0.42 ft
    more.turns.clear();
    TEST_ASSERT_FALSE(more.complete());
}

// The biggest tides move fastest, so a turn a few minutes off shows most there.
void test_a_turn_between_two_slots_is_no_false_alarm() {
    const TideWeek whole = sineWeek({TWICE_DAILY, 20, 1});
    for (int shift = -359; shift <= 359; shift += 1) {
        TideWeek w = whole;
        for (WeekTurn& t : w.turns) t.second += shift;
        TEST_ASSERT_TRUE(w.complete());
    }
}

void test_heights_made_from_very_unequal_turns_are_no_false_alarm() {
    const TideWeek whole = unequalWeek();
    // Or this would no longer test the curve going past a turn.
    TEST_ASSERT_TRUE(worstWrongWay(whole) > 0.2);
    TEST_ASSERT_TRUE(worstWrongWay(whole) < 0.4);
    TEST_ASSERT_TRUE(whole.complete());

    TideWeek w = whole;
    const size_t lowest = 15;
    TEST_ASSERT_EQUAL_INT16(-100, w.turns[lowest].height);
    w.turns.erase(w.turns.begin() + lowest);
    TEST_ASSERT_FALSE(w.complete());
}

void test_turns_on_a_slot_or_sharing_one_are_no_false_alarm() {
    // A high at second 0, then a turn every 6 hours, each exactly on a slot.
    TideWeek w = sineWeek({43200, 20, PI_ / 2});
    TEST_ASSERT_EQUAL_UINT32(0, w.turns[0].second);
    for (const WeekTurn& t : w.turns) TEST_ASSERT_EQUAL_UINT32(0, t.second % 360);
    TEST_ASSERT_TRUE(w.complete());

    // A tiny dip and rise just after a high, all before the next slot.
    const WeekTurn high = w.turns[2];
    TEST_ASSERT_TRUE(high.high);
    const std::vector<WeekTurn> dip = {{high.second + 60, (int16_t)(high.height - 1), false},
                                       {high.second + 120, high.height, true}};
    w.turns.insert(w.turns.begin() + 3, dip.begin(), dip.end());
    TEST_ASSERT_TRUE(w.complete());
}

void test_a_week_without_all_its_slots_is_not_complete() {
    TEST_ASSERT_FALSE(TideWeek().complete());
    TideWeek w = sineWeek({TWICE_DAILY, 3, 0});
    w.heights.pop_back();
    TEST_ASSERT_FALSE(w.complete());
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
    RUN_TEST(test_a_week_with_every_turn_is_complete);
    RUN_TEST(test_missing_turns_make_a_week_incomplete);
    RUN_TEST(test_a_missing_first_or_last_turn_counts_when_the_swing_is_over_the_limit);
    RUN_TEST(test_an_almost_flat_tide_needs_no_turns);
    RUN_TEST(test_a_turn_between_two_slots_is_no_false_alarm);
    RUN_TEST(test_heights_made_from_very_unequal_turns_are_no_false_alarm);
    RUN_TEST(test_turns_on_a_slot_or_sharing_one_are_no_false_alarm);
    RUN_TEST(test_a_week_without_all_its_slots_is_not_complete);
    return UNITY_END();
}
