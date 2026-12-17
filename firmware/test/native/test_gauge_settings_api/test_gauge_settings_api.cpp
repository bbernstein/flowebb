#include <unity.h>

#include <ArduinoJson.h>
#include <string>

#include "gauge/core/SettingsApi.h"

static const int64_t NOW = 1797411600;
static const ScreenInfo SCREENS[] = {{"tide", "Tide chart"}, {"moon", "Moon"}};

void setUp() {}
void tearDown() {}

static TideSeries seriesAround(int64_t from, int64_t to) {
    TideSeries s;
    s.stationId = "8447605";
    s.fetchedAt = from;
    s.points = {{from, 1.0f, 0}, {to, 2.0f, 0}};
    return s;
}

void test_status_is_loading_until_a_request_finishes() {
    TEST_ASSERT_TRUE(tideStatus(TideSeries(), false, NOW) == TideStatus::Loading);
    TEST_ASSERT_TRUE(tideStatus(TideSeries(), true, NOW) == TideStatus::None);
}

void test_status_is_ok_only_while_the_data_covers_now() {
    const TideSeries s = seriesAround(NOW - 100, NOW + 100);
    TEST_ASSERT_TRUE(tideStatus(s, true, NOW) == TideStatus::Ok);
    TEST_ASSERT_TRUE(tideStatus(s, true, NOW + 100) == TideStatus::Ok);
    TEST_ASSERT_TRUE(tideStatus(s, true, NOW + 101) == TideStatus::None);
    TEST_ASSERT_TRUE(tideStatus(s, true, NOW - 101) == TideStatus::None);
}

void test_reply_has_settings_screens_and_status() {
    GaugeSettings s;
    s.station.id = "8447605";
    s.station.name = "HYANNISPORT \"A\"";
    s.station.state = "MA";
    s.station.latitude = 41.6333f;
    s.station.timeZoneOffset = -18000;
    s.screens = {"moon"};
    s.intervalSeconds = 60;
    const std::string json = settingsReply(s, SCREENS, 2, TideStatus::Ok);

    JsonDocument doc;
    TEST_ASSERT_TRUE(deserializeJson(doc, json) == DeserializationError::Ok);
    TEST_ASSERT_EQUAL_STRING("HYANNISPORT \"A\"", doc["station"]["name"]);
    TEST_ASSERT_EQUAL(1, (int)doc["screens"].size());
    TEST_ASSERT_EQUAL(60, doc["intervalSeconds"].as<int>());
    TEST_ASSERT_EQUAL(2, (int)doc["availableScreens"].size());
    TEST_ASSERT_EQUAL_STRING("tide", doc["availableScreens"][0]["id"]);
    TEST_ASSERT_EQUAL_STRING("Tide chart", doc["availableScreens"][0]["name"]);
    TEST_ASSERT_EQUAL_STRING("moon", doc["availableScreens"][1]["id"]);
    TEST_ASSERT_EQUAL_STRING("ok", doc["tideStatus"]);

    // The page may send back what it was given.
    GaugeSettings back;
    TEST_ASSERT_EQUAL_STRING("", parseSettings(json.c_str(), json.size(), SCREENS, 2, back).c_str());
    TEST_ASSERT_EQUAL_STRING("8447605", back.station.id.c_str());
    TEST_ASSERT_EQUAL_FLOAT(41.6333f, back.station.latitude);
}

void test_reply_names_each_status() {
    JsonDocument doc;
    deserializeJson(doc, settingsReply(GaugeSettings(), SCREENS, 2, TideStatus::Loading));
    TEST_ASSERT_EQUAL_STRING("loading", doc["tideStatus"]);
    TEST_ASSERT_EQUAL_STRING("", doc["station"]["id"]);
    deserializeJson(doc, settingsReply(GaugeSettings(), SCREENS, 2, TideStatus::None));
    TEST_ASSERT_EQUAL_STRING("none", doc["tideStatus"]);
}

void test_error_reply() {
    TEST_ASSERT_EQUAL_STRING("{\"error\":\"Could not save\"}", errorReply("Could not save").c_str());
    TEST_ASSERT_EQUAL_STRING("{\"error\":\"a \\\"b\\\"\"}", errorReply("a \"b\"").c_str());
}

void test_spots_an_api_error_in_a_200_answer() {
    // Both shapes copied from api.flowebb.com.
    const std::string bad = "{\"errors\":[{\"message\":\"invalid latitude: 999.000000\",\"path\":[\"stations\"]}],";
    const std::string good = "{\"data\":{\"stations\":[{\"id\":\"TEC4777\",\"name\":\"errors\"";
    TEST_ASSERT_TRUE(isApiError(bad.data(), bad.size()));
    TEST_ASSERT_FALSE(isApiError(good.data(), good.size()));
    TEST_ASSERT_FALSE(isApiError(bad.data(), 5));
    TEST_ASSERT_FALSE(isApiError("", 0));
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_status_is_loading_until_a_request_finishes);
    RUN_TEST(test_status_is_ok_only_while_the_data_covers_now);
    RUN_TEST(test_reply_has_settings_screens_and_status);
    RUN_TEST(test_reply_names_each_status);
    RUN_TEST(test_error_reply);
    RUN_TEST(test_spots_an_api_error_in_a_200_answer);
    return UNITY_END();
}
