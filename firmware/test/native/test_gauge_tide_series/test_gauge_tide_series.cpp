#include <unity.h>

#include <ArduinoJson.h>
#include <cmath>
#include <string>

#include "gauge/core/TideSeries.h"
#include "gauge/core/TideWeek.h"

// 2026-12-16T09:00:00Z; station-local (UTC-5) is 04:00.
static const int64_t NOW = 1797411600;
static const int32_t EST = -18000;

void setUp() {}
void tearDown() {}

static std::string pred(int64_t ts, const char* local, const char* height) {
    return "{\"timestamp\":" + std::to_string(ts * 1000) + ",\"localTime\":\"" + local +
           "\",\"height\":" + height + "}";
}
static std::string ext(const char* type, int64_t ts, const char* local, const char* height) {
    return std::string("{\"type\":") + type + ",\"timestamp\":" + std::to_string(ts * 1000) +
           ",\"localTime\":\"" + local + "\",\"height\":" + height + "}";
}
static std::string wrap(const std::string& preds, const std::string& exts) {
    return "{\"data\":{\"tides\":{\"predictions\":[" + preds + "],\"extremes\":[" + exts + "]}}}";
}
static ParseResult parse(const std::string& j, TideSeries& out, int64_t now = NOW) {
    return parseTides(j.c_str(), j.size(), "9414290", now, out);
}

static std::string sample() {
    return wrap(pred(NOW - 360, "2026-12-16T03:54:00", "2.5") + "," +
                    pred(NOW, "2026-12-16T04:00:00", "2.93") + "," +
                    pred(NOW + 360, "2026-12-16T04:06:00", "3.0"),
                ext("\"HIGH\"", NOW + 3420, "2026-12-16T04:57:00", "3.105"));
}

static TideSeries makeSeries() {
    TideSeries s;
    s.stationId = "9414290";
    s.fetchedAt = NOW;
    s.points = {{NOW, 1.0f, EST}, {NOW + 360, 2.0f, EST}, {NOW + 720, 4.0f, EST}};
    return s;
}

void test_parses_points_turns_and_offsets() {
    TideSeries s;
    TEST_ASSERT_EQUAL(ParseResult::Ok, parse(sample(), s));
    TEST_ASSERT_EQUAL(3, (int)s.points.size());
    TEST_ASSERT_EQUAL_INT64(NOW - 360, s.points[0].time);
    TEST_ASSERT_EQUAL_INT64(NOW, s.points[1].time);
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 2.93f, s.points[1].height);
    TEST_ASSERT_EQUAL_INT32(-18000, s.points[1].offset);
    TEST_ASSERT_EQUAL(1, (int)s.turns.size());
    TEST_ASSERT_TRUE(s.turns[0].high);
    TEST_ASSERT_EQUAL_INT64(NOW + 3420, s.turns[0].time);
    TEST_ASSERT_EQUAL_INT32(-18000, s.turns[0].offset);
    TEST_ASSERT_EQUAL_STRING("9414290", s.stationId.c_str());
    TEST_ASSERT_EQUAL_INT64(NOW, s.fetchedAt);
}

void test_clock_change_gives_each_turn_its_own_offset() {
    // US clocks fall back on 2026-11-01 at 06:00Z.
    int64_t t1 = 1793511000;  // 2026-11-01T05:30:00Z
    int64_t t2 = t1 + 7200;   // 07:30:00Z
    std::string j = wrap(pred(t1, "2026-11-01T01:30:00", "1.0") + "," + pred(t2, "2026-11-01T02:30:00", "2.0"),
                         ext("\"LOW\"", t1, "2026-11-01T01:30:00", "1.0") + "," +
                             ext("\"HIGH\"", t2, "2026-11-01T02:30:00", "2.0"));
    TideSeries s;
    TEST_ASSERT_EQUAL(ParseResult::Ok, parse(j, s, t1));
    TEST_ASSERT_EQUAL(2, (int)s.turns.size());
    TEST_ASSERT_EQUAL_INT32(-14400, s.turns[0].offset);
    TEST_ASSERT_EQUAL_INT32(-18000, s.turns[1].offset);
    TEST_ASSERT_EQUAL_STRING("1:30am", clockText(s.turns[0].time, s.turns[0].offset).c_str());
    TEST_ASSERT_EQUAL_STRING("2:30am", clockText(s.turns[1].time, s.turns[1].offset).c_str());
}

void test_failed_parse_keeps_old_data() {
    TideSeries s = makeSeries();
    s.fetchedAt = 42;
    std::string good = sample();
    std::string truncated = good.substr(0, good.size() / 2);
    std::string err = "{\"errors\":[{\"message\":\"x\"}]}";
    std::string one = wrap(pred(NOW, "2026-12-16T04:00:00", "1.0"), "");
    TEST_ASSERT_EQUAL(ParseResult::BadJson, parse(truncated, s));
    TEST_ASSERT_EQUAL(ParseResult::ApiError, parse(err, s));
    TEST_ASSERT_EQUAL(ParseResult::NoData, parse(one, s));
    TEST_ASSERT_EQUAL(3, (int)s.points.size());
    TEST_ASSERT_EQUAL_INT64(42, s.fetchedAt);
    TEST_ASSERT_EQUAL_STRING("9414290", s.stationId.c_str());
    TEST_ASSERT_EQUAL(0, (int)s.turns.size());
}

void test_flat_zero_line_without_turns_is_no_data() {
    std::string p = pred(NOW, "2026-12-16T04:00:00", "0") + "," + pred(NOW + 360, "2026-12-16T04:06:00", "0.0");
    TideSeries s;
    TEST_ASSERT_EQUAL(ParseResult::NoData, parse(wrap(p, ""), s));
    TEST_ASSERT_EQUAL(ParseResult::Ok,
                      parse(wrap(p, ext("\"LOW\"", NOW + 100, "2026-12-16T04:01:40", "0.0")), s));
    TEST_ASSERT_EQUAL(1, (int)s.turns.size());
}

void test_entries_with_wrong_types_are_skipped() {
    std::string p = pred(NOW, "2026-12-16T04:00:00", "1.0") + "," + pred(NOW + 360, "2026-12-16T04:06:00", "null") +
                    "," + pred(NOW + 720, "2026-12-16T04:12:00", "2.0");
    std::string e = ext("\"HIGH\"", NOW + 1000, "2026-12-16T04:16:40", "3.0") + "," +
                    ext("\"MIDDLE\"", NOW + 2000, "2026-12-16T04:33:20", "1.0") + "," +
                    ext("5", NOW + 3000, "2026-12-16T04:50:00", "1.0");
    TideSeries s;
    TEST_ASSERT_EQUAL(ParseResult::Ok, parse(wrap(p, e), s));
    TEST_ASSERT_EQUAL(2, (int)s.points.size());
    TEST_ASSERT_EQUAL_INT64(NOW + 720, s.points[1].time);
    TEST_ASSERT_EQUAL(1, (int)s.turns.size());
}

void test_out_of_order_and_duplicate_points_end_up_ascending() {
    std::string p = pred(NOW + 720, "2026-12-16T04:12:00", "3.0") + "," + pred(NOW, "2026-12-16T04:00:00", "1.0") +
                    "," + pred(NOW + 360, "2026-12-16T04:06:00", "2.0") + "," +
                    pred(NOW + 360, "2026-12-16T04:06:00", "2.0");
    std::string e = ext("\"LOW\"", NOW + 900, "2026-12-16T04:15:00", "0.5") + "," +
                    ext("\"HIGH\"", NOW + 300, "2026-12-16T04:05:00", "3.5") + "," +
                    ext("\"HIGH\"", NOW + 300, "2026-12-16T04:05:00", "3.5");
    TideSeries s;
    TEST_ASSERT_EQUAL(ParseResult::Ok, parse(wrap(p, e), s));
    TEST_ASSERT_EQUAL(3, (int)s.points.size());
    for (size_t i = 1; i < s.points.size(); i++) TEST_ASSERT_TRUE(s.points[i - 1].time < s.points[i].time);
    TEST_ASSERT_EQUAL(2, (int)s.turns.size());
    TEST_ASSERT_TRUE(s.turns[0].time < s.turns[1].time);
    TEST_ASSERT_TRUE(s.turns[0].high);
}

void test_height_interpolates_and_is_nan_outside() {
    TideSeries s = makeSeries();
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 1.0f, heightAt(s, NOW));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 1.5f, heightAt(s, NOW + 180));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 3.0f, heightAt(s, NOW + 540));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 4.0f, heightAt(s, NOW + 720));
    TEST_ASSERT_TRUE(std::isnan(heightAt(s, NOW - 1)));
    TEST_ASSERT_TRUE(std::isnan(heightAt(s, NOW + 721)));
    TEST_ASSERT_TRUE(std::isnan(heightAt(TideSeries(), NOW)));
}

void test_direction_follows_the_next_turn() {
    TideSeries s;
    s.points = {{NOW - 360, 1.0f, EST}, {NOW, 2.0f, EST}};
    s.turns = {{NOW - 100, 0.1f, false, EST}, {NOW + 100, 4.0f, true, EST}, {NOW + 900, 0.2f, false, EST}};
    TEST_ASSERT_EQUAL(1, nextTurn(s, NOW));
    TEST_ASSERT_TRUE(isRising(s, NOW));
    TEST_ASSERT_EQUAL(2, nextTurn(s, NOW + 100));
    TEST_ASSERT_FALSE(isRising(s, NOW + 100));
    // No turn left ahead: the last one passed was a low, so the water is rising.
    TEST_ASSERT_EQUAL(-1, nextTurn(s, NOW + 900));
    TEST_ASSERT_TRUE(isRising(s, NOW + 900));
    s.turns.back().high = true;
    TEST_ASSERT_FALSE(isRising(s, NOW + 900));
    // No turns at all: compare heights.
    s.turns.clear();
    TEST_ASSERT_EQUAL(-1, nextTurn(s, NOW));
    TEST_ASSERT_TRUE(isRising(s, NOW));
    s.points = {{NOW - 360, 2.0f, EST}, {NOW, 1.0f, EST}};
    TEST_ASSERT_FALSE(isRising(s, NOW));
    TEST_ASSERT_FALSE(isRising(TideSeries(), NOW));
}

void test_covers_now_only_inside_the_data() {
    TideSeries s = makeSeries();
    TEST_ASSERT_TRUE(coversNow(s, NOW));
    TEST_ASSERT_TRUE(coversNow(s, NOW + 720));
    TEST_ASSERT_FALSE(coversNow(s, NOW - 1));
    TEST_ASSERT_FALSE(coversNow(s, NOW + 721));
    TEST_ASSERT_FALSE(coversNow(TideSeries(), NOW));
}

void test_offset_at_uses_the_nearest_point() {
    TideSeries s;
    s.points = {{1000, 1.0f, -14400}, {2000, 1.0f, -18000}};
    TEST_ASSERT_EQUAL_INT32(-14400, offsetAt(s, 1400, 7));
    TEST_ASSERT_EQUAL_INT32(-18000, offsetAt(s, 1600, 7));
    TEST_ASSERT_EQUAL_INT32(-14400, offsetAt(s, 0, 7));
    TEST_ASSERT_EQUAL_INT32(-18000, offsetAt(s, 9000, 7));
    TEST_ASSERT_EQUAL_INT32(7, offsetAt(TideSeries(), 1000, 7));
}

// More tides after the last point, up to and including `end`.
static void addPoints(TideSeries& s, int64_t end) {
    for (int64_t t = s.points.back().time + 360; t < end; t += 360) s.points.push_back({t, 1.0f, EST});
    s.points.push_back({end, 1.0f, EST});
}

void test_refresh_rule() {
    const int64_t H = 3600;
    TideSeries s = makeSeries();
    addPoints(s, NOW + 49 * H);
    TEST_ASSERT_FALSE(needsRefresh(s, "9414290", NOW));
    TEST_ASSERT_FALSE(needsRefresh(s, "9414290", NOW + 12 * H - 1));
    TEST_ASSERT_TRUE(needsRefresh(s, "9414290", NOW + 12 * H));
    TEST_ASSERT_TRUE(needsRefresh(s, "9999999", NOW));
    TideSeries never = s;
    never.fetchedAt = 0;
    TEST_ASSERT_TRUE(needsRefresh(never, "9414290", NOW));
    // Short data: only retried after 15 minutes, so a short answer does not
    // make the device ask on every pass.
    TideSeries shortData = makeSeries();
    TEST_ASSERT_FALSE(needsRefresh(shortData, "9414290", NOW));
    TEST_ASSERT_FALSE(needsRefresh(shortData, "9414290", NOW + 899));
    TEST_ASSERT_TRUE(needsRefresh(shortData, "9414290", NOW + 900));
    // Data reaching exactly 13 h ahead is enough.
    TideSeries edge = makeSeries();
    addPoints(edge, NOW + 900 + 13 * H);
    TEST_ASSERT_FALSE(needsRefresh(edge, "9414290", NOW + 900));
    TEST_ASSERT_TRUE(needsRefresh(edge, "9414290", NOW + 901));
}

void test_stale_after_30_days() {
    TideSeries s = makeSeries();
    TEST_ASSERT_FALSE(isStale(s, NOW + 30 * 86400));
    TEST_ASSERT_TRUE(isStale(s, NOW + 30 * 86400 + 1));
}

void test_clock_text() {
    TEST_ASSERT_EQUAL_STRING("12:00am", clockText(0, 0).c_str());
    TEST_ASSERT_EQUAL_STRING("12:00pm", clockText(12 * 3600, 0).c_str());
    TEST_ASSERT_EQUAL_STRING("4:05pm", clockText(16 * 3600 + 300, 0).c_str());
    TEST_ASSERT_EQUAL_STRING("12:05am", clockText(300, 0).c_str());
    TEST_ASSERT_EQUAL_STRING("11:59pm", clockText(0, -60).c_str());
    // Before 1970 still works.
    TEST_ASSERT_EQUAL_STRING("11:00pm", clockText(-3600, 0).c_str());
}

void test_local_iso() {
    TEST_ASSERT_EQUAL_STRING("2026-12-16T04:00:00", stationLocalIso(NOW, EST).c_str());
    TEST_ASSERT_EQUAL_STRING("2026-12-16T16:54:00", stationLocalIso(NOW + 12 * 3600 + 54 * 60, EST).c_str());
    TEST_ASSERT_EQUAL_STRING("1970-01-01T00:00:00", stationLocalIso(0, 0).c_str());
    TEST_ASSERT_EQUAL_STRING("2024-02-29T00:00:00", stationLocalIso(1709164800, 0).c_str());
}

void test_request_window() {
    std::string body = tidesRequestBody("9414290", NOW - 13 * 3600, NOW + 49 * 3600, EST);
    JsonDocument doc;
    TEST_ASSERT_TRUE(deserializeJson(doc, body) == DeserializationError::Ok);
    TEST_ASSERT_EQUAL_STRING("9414290", doc["variables"]["stationId"].as<const char*>());
    TEST_ASSERT_EQUAL_STRING(stationLocalIso(NOW - 13 * 3600, EST).c_str(),
                             doc["variables"]["startDateTime"].as<const char*>());
    TEST_ASSERT_EQUAL_STRING(stationLocalIso(NOW + 49 * 3600, EST).c_str(),
                             doc["variables"]["endDateTime"].as<const char*>());
    std::string q = doc["query"].as<const char*>();
    TEST_ASSERT_TRUE(q.find("9414290") == std::string::npos);
    TEST_ASSERT_TRUE(q.find("$stationId") != std::string::npos);
    TEST_ASSERT_TRUE(q.find("predictions") != std::string::npos);
    TEST_ASSERT_TRUE(q.find("extremes") != std::string::npos);
}

void test_request_for_a_week() {
    // NOW's week starts on Thursday 2026-12-10 at 00:00Z, 19:00 the day before at the station.
    const int64_t start = weekOf(NOW) * WEEK_S;
    std::string body = tidesRequestBody("9414290", start - 7200, start + WEEK_S + 7200, -18000);
    JsonDocument doc;
    TEST_ASSERT_TRUE(deserializeJson(doc, body) == DeserializationError::Ok);
    TEST_ASSERT_EQUAL_STRING("2026-12-09T17:00:00", doc["variables"]["startDateTime"].as<const char*>());
    TEST_ASSERT_EQUAL_STRING("2026-12-16T21:00:00", doc["variables"]["endDateTime"].as<const char*>());
}

void test_height_text() {
    TEST_ASSERT_EQUAL_STRING("3.2 ft", heightText(3.21f).c_str());
    TEST_ASSERT_EQUAL_STRING("-1.4 ft", heightText(-1.4f).c_str());
    // Low water is often just under zero; "-0.0" looks broken.
    TEST_ASSERT_EQUAL_STRING("0.0 ft", heightText(-0.04f).c_str());
    TEST_ASSERT_EQUAL_STRING("-0.1 ft", heightText(-0.06f).c_str());
    TEST_ASSERT_EQUAL_STRING("", heightText(NAN).c_str());
}

// Tides every 6 minutes from 24 h before NOW to 49 h after, except between
// `from` and `to`, whose own points are kept.
static TideSeries seriesWithHole(int64_t from, int64_t to) {
    TideSeries s;
    s.stationId = "9414290";
    s.fetchedAt = NOW;
    for (int64_t t = NOW - 24 * 3600; t <= NOW + 49 * 3600; t += 360) {
        if (t > from && t < to) continue;
        s.points.push_back({t, 2.0f, EST});
    }
    return s;
}

void test_no_height_inside_a_hole_in_the_data() {
    const int64_t from = NOW - 10 * 3600, to = NOW + 10 * 3600;
    const TideSeries s = seriesWithHole(from, to);
    TEST_ASSERT_TRUE(std::isnan(heightAt(s, NOW)));
    TEST_ASSERT_TRUE(std::isnan(heightAt(s, from + 1)));
    TEST_ASSERT_TRUE(std::isnan(heightAt(s, to - 1)));
    TEST_ASSERT_FALSE(coversNow(s, NOW));
    TEST_ASSERT_FALSE(coversNow(s, from + 1));
    TEST_ASSERT_FALSE(coversNow(s, to - 1));
}

void test_the_data_on_both_sides_of_a_hole_still_counts() {
    const int64_t from = NOW - 10 * 3600, to = NOW + 10 * 3600;
    const TideSeries s = seriesWithHole(from, to);
    const int64_t known[] = {from - 180, from, to, to + 180};
    for (int64_t t : known) {
        TEST_ASSERT_FLOAT_WITHIN(0.001f, 2.0f, heightAt(s, t));
        TEST_ASSERT_TRUE(coversNow(s, t));
    }
}

void test_points_up_to_thirty_minutes_apart_are_joined() {
    TideSeries s;
    s.points = {{NOW, 1.0f, EST}, {NOW + 1800, 3.0f, EST}, {NOW + 1800 + 1801, 5.0f, EST}};
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 2.0f, heightAt(s, NOW + 900));
    TEST_ASSERT_TRUE(coversNow(s, NOW + 900));
    TEST_ASSERT_TRUE(std::isnan(heightAt(s, NOW + 2700)));
    TEST_ASSERT_FALSE(coversNow(s, NOW + 2700));
    // A point itself is always known, whatever is around it.
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 3.0f, heightAt(s, NOW + 1800));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 5.0f, heightAt(s, NOW + 3601));
}

void test_refresh_inside_a_hole_waits_fifteen_minutes() {
    const TideSeries s = seriesWithHole(NOW, NOW + 10 * 3600);
    TEST_ASSERT_FALSE(needsRefresh(s, "9414290", NOW + 899));
    TEST_ASSERT_TRUE(needsRefresh(s, "9414290", NOW + 900));
    // Past the hole the same data is good again.
    TEST_ASSERT_FALSE(needsRefresh(s, "9414290", NOW + 10 * 3600));
}

void test_refresh_when_the_clock_stepped_back() {
    const TideSeries s = seriesWithHole(NOW, NOW);  // no hole
    TEST_ASSERT_FALSE(needsRefresh(s, "9414290", NOW));
    TEST_ASSERT_TRUE(needsRefresh(s, "9414290", NOW - 1));
    TEST_ASSERT_TRUE(needsRefresh(s, "9414290", NOW - 3600));
}

// What the gauge is left with when the owner picks another station.
void cleared_series_needs_refresh_and_is_not_ready() {
    TEST_ASSERT_TRUE(needsRefresh(TideSeries(), "9414290", NOW));
    TEST_ASSERT_FALSE(coversNow(TideSeries(), NOW));
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_parses_points_turns_and_offsets);
    RUN_TEST(test_clock_change_gives_each_turn_its_own_offset);
    RUN_TEST(test_failed_parse_keeps_old_data);
    RUN_TEST(test_flat_zero_line_without_turns_is_no_data);
    RUN_TEST(test_entries_with_wrong_types_are_skipped);
    RUN_TEST(test_out_of_order_and_duplicate_points_end_up_ascending);
    RUN_TEST(test_height_interpolates_and_is_nan_outside);
    RUN_TEST(test_direction_follows_the_next_turn);
    RUN_TEST(test_covers_now_only_inside_the_data);
    RUN_TEST(test_offset_at_uses_the_nearest_point);
    RUN_TEST(test_refresh_rule);
    RUN_TEST(test_stale_after_30_days);
    RUN_TEST(test_clock_text);
    RUN_TEST(test_height_text);
    RUN_TEST(test_local_iso);
    RUN_TEST(test_request_window);
    RUN_TEST(test_request_for_a_week);
    RUN_TEST(test_no_height_inside_a_hole_in_the_data);
    RUN_TEST(test_the_data_on_both_sides_of_a_hole_still_counts);
    RUN_TEST(test_points_up_to_thirty_minutes_apart_are_joined);
    RUN_TEST(test_refresh_inside_a_hole_waits_fifteen_minutes);
    RUN_TEST(test_refresh_when_the_clock_stepped_back);
    RUN_TEST(cleared_series_needs_refresh_and_is_not_ready);
    return UNITY_END();
}
