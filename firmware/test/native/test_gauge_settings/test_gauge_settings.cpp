#include <unity.h>

#include <cstring>
#include <string>

#include "gauge/core/GaugeSettings.h"

static const ScreenInfo KNOWN[] = {{"tide", "Tide"}, {"moon", "Moon"}, {"clock", "Clock"}};
static const int N = 3;

void setUp() {}
void tearDown() {}

static GaugeSettings sentinel() {
    GaugeSettings s;
    s.station.id = "SENTINEL";
    s.station.name = "Untouched";
    s.intervalSeconds = 300;
    return s;
}

static std::string parse(const std::string& json, GaugeSettings& out) {
    return parseSettings(json.c_str(), json.size(), KNOWN, N, out);
}

// Builds a settings object that is valid; each rejection test changes one part.
static std::string make(const std::string& id = "\"9414290\"", const std::string& name = "\"Bay\"",
                        const std::string& state = "\"CA\"", const std::string& lat = "37.8",
                        const std::string& offset = "-28800",
                        const std::string& screens = "[\"tide\",\"moon\"]",
                        const std::string& interval = "30") {
    return "{\"station\":{\"id\":" + id + ",\"name\":" + name + ",\"state\":" + state +
           ",\"latitude\":" + lat + ",\"timeZoneOffset\":" + offset + "},\"screens\":" + screens +
           ",\"intervalSeconds\":" + interval + "}";
}

static void assertAccepted(const std::string& json) {
    GaugeSettings out;
    std::string why = parse(json, out);
    TEST_ASSERT_EQUAL_STRING_MESSAGE("", why.c_str(), json.c_str());
}

// Fails unless the input is refused with a reason and `out` is left alone.
static void assertRejected(const std::string& json) {
    GaugeSettings out = sentinel();
    std::string why = parse(json, out);
    TEST_ASSERT_FALSE_MESSAGE(why.empty(), json.c_str());
    TEST_ASSERT_TRUE(why.size() < 60);
    TEST_ASSERT_EQUAL_STRING("SENTINEL", out.station.id.c_str());
    TEST_ASSERT_EQUAL_STRING("Untouched", out.station.name.c_str());
    TEST_ASSERT_EQUAL_INT(300, out.intervalSeconds);
    TEST_ASSERT_EQUAL_INT(2, (int)out.screens.size());
}

void test_valid_object_is_accepted() { assertAccepted(make()); }

void test_round_trip() {
    GaugeSettings in;
    in.station.id = "9414290";
    in.station.name = "O'Neil & <Bay>";
    in.station.state = "";
    in.station.latitude = -33.5f;
    in.station.timeZoneOffset = -28800;
    in.screens = {"moon", "tide"};
    in.intervalSeconds = 60;
    std::string json = settingsJson(in);
    GaugeSettings out = sentinel();
    TEST_ASSERT_EQUAL_STRING("", parse(json, out).c_str());
    TEST_ASSERT_EQUAL_STRING("9414290", out.station.id.c_str());
    TEST_ASSERT_EQUAL_STRING("O'Neil & <Bay>", out.station.name.c_str());
    TEST_ASSERT_EQUAL_STRING("", out.station.state.c_str());
    TEST_ASSERT_EQUAL_FLOAT(-33.5f, out.station.latitude);
    TEST_ASSERT_EQUAL_INT(-28800, out.station.timeZoneOffset);
    TEST_ASSERT_EQUAL_INT(2, (int)out.screens.size());
    TEST_ASSERT_EQUAL_STRING("moon", out.screens[0].c_str());
    TEST_ASSERT_EQUAL_STRING("tide", out.screens[1].c_str());
    TEST_ASSERT_EQUAL_INT(60, out.intervalSeconds);
    TEST_ASSERT_TRUE(out.hasStation());
    TEST_ASSERT_TRUE(out.southern());
}

void test_defaults() {
    GaugeSettings s;
    TEST_ASSERT_FALSE(s.hasStation());
    TEST_ASSERT_FALSE(s.southern());
    TEST_ASSERT_EQUAL_INT(2, (int)s.screens.size());
    TEST_ASSERT_EQUAL_STRING("tide", s.screens[0].c_str());
    TEST_ASSERT_EQUAL_STRING("moon", s.screens[1].c_str());
    TEST_ASSERT_EQUAL_INT(30, s.intervalSeconds);
}

void test_southern_is_strictly_below_zero() {
    GaugeSettings s;
    s.station.latitude = 0;
    TEST_ASSERT_FALSE(s.southern());
    s.station.latitude = -0.1f;
    TEST_ASSERT_TRUE(s.southern());
}

void test_not_json() {
    assertRejected("not json");
    assertRejected("");
    assertRejected("[1,2]");
    assertRejected("{\"station\":");
}

void test_null_pointer_is_rejected() {
    GaugeSettings out = sentinel();
    TEST_ASSERT_FALSE(parseSettings(nullptr, 0, KNOWN, N, out).empty());
}

void test_station_missing_or_wrong_type() {
    assertRejected("{\"screens\":[\"tide\"],\"intervalSeconds\":30}");
    assertRejected("{\"station\":\"x\",\"screens\":[\"tide\"],\"intervalSeconds\":30}");
}

void test_id_rules() {
    assertAccepted(make("\"ABCDEFGHIJKL\""));   // 12 characters
    assertRejected(make("\"ABCDEFGHIJKLM\""));  // 13
    assertRejected(make("\"\""));
    assertRejected(make("null"));
    assertRejected(make("9414290"));  // a number, not text
    assertRejected(make("\"94 14\""));
    assertRejected(make("\"94-14\""));
    assertRejected(make("\"94\\\"14\""));
    assertRejected(make("\"../etc\""));
}

void test_name_rules() {
    assertAccepted(make("\"1\"", "\"" + std::string(80, 'n') + "\""));
    assertRejected(make("\"1\"", "\"" + std::string(81, 'n') + "\""));
    assertRejected(make("\"1\"", "\"\""));
    assertRejected(make("\"1\"", "null"));
}

void test_state_rules() {
    assertAccepted(make("\"1\"", "\"Bay\"", "\"\""));  // the page sends "" when there is none
    assertAccepted(make("\"1\"", "\"Bay\"", "\"" + std::string(20, 's') + "\""));
    assertRejected(make("\"1\"", "\"Bay\"", "\"" + std::string(21, 's') + "\""));
    assertRejected(make("\"1\"", "\"Bay\"", "null"));
    assertRejected("{\"station\":{\"id\":\"1\",\"name\":\"Bay\",\"latitude\":1,\"timeZoneOffset\":0},"
                   "\"screens\":[\"tide\"],\"intervalSeconds\":30}");  // state missing
}

void test_latitude_rules() {
    assertAccepted(make("\"1\"", "\"Bay\"", "\"\"", "90"));
    assertAccepted(make("\"1\"", "\"Bay\"", "\"\"", "-90"));
    assertRejected(make("\"1\"", "\"Bay\"", "\"\"", "90.001"));
    assertRejected(make("\"1\"", "\"Bay\"", "\"\"", "-90.001"));
    assertRejected(make("\"1\"", "\"Bay\"", "\"\"", "1e999"));
    assertRejected(make("\"1\"", "\"Bay\"", "\"\"", "\"37.8\""));
    assertRejected(make("\"1\"", "\"Bay\"", "\"\"", "null"));
    assertRejected(make("\"1\"", "\"Bay\"", "\"\"", "true"));
}

void test_offset_rules() {
    assertAccepted(make("\"1\"", "\"Bay\"", "\"\"", "0", "50400"));
    assertAccepted(make("\"1\"", "\"Bay\"", "\"\"", "0", "-50400"));
    assertRejected(make("\"1\"", "\"Bay\"", "\"\"", "0", "50401"));
    assertRejected(make("\"1\"", "\"Bay\"", "\"\"", "0", "-50401"));
    assertRejected(make("\"1\"", "\"Bay\"", "\"\"", "0", "99999999999"));
    assertRejected(make("\"1\"", "\"Bay\"", "\"\"", "0", "3600.5"));
    assertRejected(make("\"1\"", "\"Bay\"", "\"\"", "0", "\"3600\""));
}

void test_screen_rules() {
    const std::string a = "\"1\"", b = "\"Bay\"", c = "\"\"";
    assertAccepted(make(a, b, c, "0", "0", "[\"clock\"]"));
    assertAccepted(make(a, b, c, "0", "0", "[\"clock\",\"tide\",\"moon\"]"));
    assertRejected(make(a, b, c, "0", "0", "[]"));
    assertRejected(make(a, b, c, "0", "0", "[\"tide\",\"nope\"]"));
    assertRejected(make(a, b, c, "0", "0", "[\"tide\",\"tide\"]"));
    assertRejected(make(a, b, c, "0", "0", "[\"tide\",3]"));
    assertRejected(make(a, b, c, "0", "0", "\"tide\""));
    assertRejected("{\"station\":{\"id\":\"1\",\"name\":\"Bay\",\"state\":\"\",\"latitude\":0,"
                   "\"timeZoneOffset\":0},\"intervalSeconds\":30}");  // screens missing
}

void test_interval_rules() {
    const std::string a = "\"1\"", b = "\"Bay\"", c = "\"\"", sc = "[\"tide\"]";
    assertAccepted(make(a, b, c, "0", "0", sc, "10"));
    assertAccepted(make(a, b, c, "0", "0", sc, "30"));
    assertAccepted(make(a, b, c, "0", "0", sc, "60"));
    assertAccepted(make(a, b, c, "0", "0", sc, "300"));
    assertRejected(make(a, b, c, "0", "0", sc, "0"));
    assertRejected(make(a, b, c, "0", "0", sc, "20"));
    assertRejected(make(a, b, c, "0", "0", sc, "301"));
    assertRejected(make(a, b, c, "0", "0", sc, "-30"));
    assertRejected(make(a, b, c, "0", "0", sc, "30.5"));
    assertRejected(make(a, b, c, "0", "0", sc, "\"30\""));
    assertRejected("{\"station\":{\"id\":\"1\",\"name\":\"Bay\",\"state\":\"\",\"latitude\":0,"
                   "\"timeZoneOffset\":0},\"screens\":[\"tide\"]}");  // interval missing
}

void test_length_is_respected() {
    // The buffer is not NUL-terminated at len: trailing text must not be read.
    std::string json = make();
    std::string padded = json + "garbage";
    GaugeSettings out;
    TEST_ASSERT_EQUAL_STRING("", parseSettings(padded.c_str(), json.size(), KNOWN, N, out).c_str());
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_valid_object_is_accepted);
    RUN_TEST(test_round_trip);
    RUN_TEST(test_defaults);
    RUN_TEST(test_southern_is_strictly_below_zero);
    RUN_TEST(test_not_json);
    RUN_TEST(test_null_pointer_is_rejected);
    RUN_TEST(test_station_missing_or_wrong_type);
    RUN_TEST(test_id_rules);
    RUN_TEST(test_name_rules);
    RUN_TEST(test_state_rules);
    RUN_TEST(test_latitude_rules);
    RUN_TEST(test_offset_rules);
    RUN_TEST(test_screen_rules);
    RUN_TEST(test_interval_rules);
    RUN_TEST(test_length_is_respected);
    return UNITY_END();
}
