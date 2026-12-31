// The gauge's check for settings sent from the website: the request and what
// the answer means. Run from firmware/: pio test -e native

#include <ArduinoJson.h>
#include <unity.h>

#include <cstdlib>
#include <initializer_list>
#include <string>

#include "gauge/core/DeviceSettings.h"

namespace {

const ScreenInfo KNOWN[] = {{"tide", "Tide"}, {"moon", "Moon"}};
const int N = 2;
const char* const KEY = "5d2611d5a4dd2b40b277dfdb5ecf5b49";  // the shared example
const char* const VERSION = "0123456789abcdef0123456789abcdef";

GaugeSettings current() {
    GaugeSettings s;
    s.screens = {"tide"};
    s.intervalSeconds = 300;
    return s;
}

CheckAnswer parse(const std::string& json) {
    return parseDeviceSettings(json.c_str(), json.size(), KNOWN, N, current());
}

std::string quoted(const std::string& text) { return "\"" + text + "\""; }

std::string answer(const std::string& deviceSettings) {
    return "{\"data\":{\"deviceSettings\":" + deviceSettings + "}}";
}

std::string make(const std::string& screens = "[\"moon\",\"tide\"]", const std::string& id = "\"8443970\"",
                 const std::string& version = quoted(VERSION), const std::string& offset = "-18000",
                 const std::string& interval = "60", const std::string& name = "\"Boston\"") {
    return answer("{\"version\":" + version + ",\"station\":{\"id\":" + id + ",\"name\":" + name +
                  ",\"state\":\"MA\",\"latitude\":42.35,\"timeZoneOffset\":" + offset + "},\"screens\":" + screens +
                  ",\"intervalSeconds\":" + interval + "}");
}

void assertKind(CheckKind kind, const std::string& json) {
    CheckAnswer a = parse(json);
    TEST_ASSERT_EQUAL_INT_MESSAGE((int)kind, (int)a.kind, json.substr(0, 300).c_str());
    if (kind == CheckKind::Failed || kind == CheckKind::Nothing) {
        TEST_ASSERT_EQUAL_STRING("", a.version.c_str());
    }
    if (kind != CheckKind::Settings) TEST_ASSERT_FALSE(a.settings.hasStation());
}

void assertUnusable(const std::string& json) {
    assertKind(CheckKind::Unusable, json);
    TEST_ASSERT_EQUAL_STRING(VERSION, parse(json).version.c_str());
}

// Refuses allocation number `failAt`, counting from 0, and all later ones if
// `forGood`. Never refuses a resize: ArduinoJson 7.4.3 crashes if it can't shrink
// a string it has read.
class FailingAllocator : public ArduinoJson::Allocator {
    const int failAt;
    const bool forGood;

    bool refuse() {
        const int n = count++;
        return n == failAt || (forGood && n > failAt);
    }

public:
    int count = 0;
    FailingAllocator(int failAt, bool forGood) : failAt(failAt), forGood(forGood) {}
    void* allocate(size_t size) override { return refuse() ? nullptr : malloc(size); }
    void deallocate(void* p) override { free(p); }
    void* reallocate(void* p, size_t size) override { return realloc(p, size); }
};

}  // namespace

void setUp() {}
void tearDown() {}

void test_request_sends_the_key_only_as_a_variable() {
    const std::string body = deviceSettingsRequestBody(KEY);
    JsonDocument doc;
    TEST_ASSERT_FALSE(deserializeJson(doc, body));
    TEST_ASSERT_EQUAL_STRING(KEY, doc["variables"]["key"].as<const char*>());
    TEST_ASSERT_EQUAL_INT(1, (int)doc["variables"].size());
    TEST_ASSERT_TRUE(body.find(KEY) == body.rfind(KEY));
    TEST_ASSERT_TRUE(std::string(doc["query"].as<const char*>()).find(KEY) == std::string::npos);
}

void test_request_asks_for_every_field_by_its_schema_name() {
    JsonDocument doc;
    TEST_ASSERT_FALSE(deserializeJson(doc, deviceSettingsRequestBody(KEY)));
    TEST_ASSERT_EQUAL_STRING("GetDeviceSettings", doc["operationName"].as<const char*>());
    TEST_ASSERT_EQUAL_STRING(
        "query GetDeviceSettings($key: String!) { deviceSettings(key: $key) {"
        " version station { id name state latitude timeZoneOffset } screens intervalSeconds } }",
        doc["query"].as<const char*>());
}

void test_a_key_with_quotes_cannot_change_the_request() {
    const std::string odd = "a\"}\\";
    JsonDocument doc;
    TEST_ASSERT_FALSE(deserializeJson(doc, deviceSettingsRequestBody(odd)));
    TEST_ASSERT_EQUAL_STRING(odd.c_str(), doc["variables"]["key"].as<const char*>());
}

void test_a_full_answer_is_settings() {
    CheckAnswer a = parse(make());
    TEST_ASSERT_EQUAL_INT((int)CheckKind::Settings, (int)a.kind);
    TEST_ASSERT_EQUAL_STRING(VERSION, a.version.c_str());
    TEST_ASSERT_EQUAL_STRING("8443970", a.settings.station.id.c_str());
    TEST_ASSERT_EQUAL_STRING("Boston", a.settings.station.name.c_str());
    TEST_ASSERT_EQUAL_STRING("MA", a.settings.station.state.c_str());
    TEST_ASSERT_EQUAL_FLOAT(42.35f, a.settings.station.latitude);
    TEST_ASSERT_EQUAL_INT(-18000, a.settings.station.timeZoneOffset);
    TEST_ASSERT_EQUAL_INT(2, (int)a.settings.screens.size());
    TEST_ASSERT_EQUAL_STRING("moon", a.settings.screens[0].c_str());
    TEST_ASSERT_EQUAL_STRING("tide", a.settings.screens[1].c_str());
    TEST_ASSERT_EQUAL_INT(60, a.settings.intervalSeconds);
}

void test_null_without_errors_is_nothing() { assertKind(CheckKind::Nothing, answer("null")); }

void test_any_errors_is_failed() {
    const char* errors = "\"errors\":[{\"message\":\"unavailable\"}]";
    assertKind(CheckKind::Failed, std::string("{") + errors + ",\"data\":{\"deviceSettings\":null}}");
    assertKind(CheckKind::Failed, std::string("{") + errors + ",\"data\":null}");
    assertKind(CheckKind::Failed, std::string("{") + errors + "}");
    assertKind(CheckKind::Failed, "{\"data\":{\"deviceSettings\":null},\"errors\":[]}");
    assertKind(CheckKind::Failed, "{\"data\":{\"deviceSettings\":null},\"errors\":null}");
    std::string full = make();
    full.insert(1, std::string(errors) + ",");
    assertKind(CheckKind::Failed, full);
}

void test_unreadable_or_shapeless_answers_are_failed() {
    const char* bad[] = {"",
                         "not json",
                         "<html>502</html>",
                         "null",
                         "7",
                         "\"data\"",
                         "[]",
                         "{}",
                         "{\"data\":null}",
                         "{\"data\":7}",
                         "{\"data\":[]}",
                         "{\"data\":{}}",
                         "{\"data\":{\"other\":null}}",
                         "{\"data\":{\"deviceSettings\":7}}",
                         "{\"data\":{\"deviceSettings\":\"x\"}}",
                         "{\"data\":{\"deviceSettings\":false}}",
                         "{\"data\":{\"deviceSettings\":[]}}",
                         "{\"data\":{\"deviceSettings\":{}}}"};
    for (const char* json : bad) assertKind(CheckKind::Failed, json);
    const CheckAnswer a = parseDeviceSettings(nullptr, 10, KNOWN, N, current());
    TEST_ASSERT_EQUAL_INT((int)CheckKind::Failed, (int)a.kind);
}

void test_an_answer_without_a_usable_version_is_failed() {
    const std::string versions[] = {"null", "7", "true", "\"\"", "[\"a\"]", "{}", quoted(std::string(65, 'a'))};
    for (const std::string& v : versions) {
        assertKind(CheckKind::Failed, make("[\"tide\"]", "\"8443970\"", v));
    }
    CheckAnswer a = parse(make("[\"tide\"]", "\"8443970\"", quoted(std::string(64, 'a'))));
    TEST_ASSERT_EQUAL_INT((int)CheckKind::Settings, (int)a.kind);
}

// Each length gets its own buffer, so that a read past the end can be caught.
void test_an_answer_cut_off_anywhere_is_never_believed() {
    const std::string whole[] = {make(), answer("null")};
    for (const std::string& json : whole) {
        for (size_t len = 0; len < json.size(); len++) {
            std::string part(json.begin(), json.begin() + len);
            CheckAnswer a = parseDeviceSettings(part.data(), part.size(), KNOWN, N, current());
            TEST_ASSERT_EQUAL_INT_MESSAGE((int)CheckKind::Failed, (int)a.kind, part.c_str());
        }
    }
}

void test_reads_no_further_than_the_length() {
    const std::string json = answer("null") + "garbage";
    CheckAnswer a = parseDeviceSettings(json.data(), json.size() - 9, KNOWN, N, current());
    TEST_ASSERT_EQUAL_INT((int)CheckKind::Failed, (int)a.kind);
}

void test_unknown_screens_are_dropped() {
    CheckAnswer a = parse(make("[\"sun\",\"moon\",\"sun\"]"));
    TEST_ASSERT_EQUAL_INT((int)CheckKind::Settings, (int)a.kind);
    TEST_ASSERT_EQUAL_INT(1, (int)a.settings.screens.size());
    TEST_ASSERT_EQUAL_STRING("moon", a.settings.screens[0].c_str());
}

void test_with_no_known_screen_the_current_ones_stay() {
    for (const char* screens : {"[\"sun\"]", "[]"}) {
        CheckAnswer a = parse(make(screens));
        TEST_ASSERT_EQUAL_INT((int)CheckKind::Settings, (int)a.kind);
        TEST_ASSERT_EQUAL_INT(1, (int)a.settings.screens.size());
        TEST_ASSERT_EQUAL_STRING("tide", a.settings.screens[0].c_str());
        TEST_ASSERT_EQUAL_INT(60, a.settings.intervalSeconds);  // the rest still applies
    }
}

void test_settings_the_gauge_cannot_accept_are_unusable() {
    assertUnusable(make("[\"tide\"]", quoted(std::string(13, '1'))));  // 13 characters
    assertUnusable(make("[\"tide\"]", "7"));
    assertUnusable(make("[\"tide\"]", "null"));
    assertUnusable(make("[\"tide\",\"tide\"]"));
    assertUnusable(make("[\"tide\",7]"));
    assertUnusable(make("[null]"));
    assertUnusable(make("\"tide\""));
    assertUnusable(make("null"));
    const std::string v = quoted(VERSION);
    const std::string id = "\"8443970\"";
    for (const char* offset : {"-300.5", "\"-18000\"", "1e30", "99999999999999999999", "-2147483649", "50401"}) {
        assertUnusable(make("[\"tide\"]", id, v, offset));
    }
    for (const char* interval : {"-1", "0", "45", "4294967356", "1e30", "\"60\"", "null"}) {
        assertUnusable(make("[\"tide\"]", id, v, "-18000", interval));
    }
    assertUnusable(make("[\"tide\"]", id, v, "-18000", "60", quoted(std::string(81, 'n'))));
    assertUnusable(answer("{\"version\":" + v + "}"));
    assertUnusable(answer("{\"version\":" + v + ",\"station\":7,\"screens\":[\"tide\"],\"intervalSeconds\":60}"));
}

void test_an_over_long_answer_is_not_read() {
    std::string json = make();
    json += std::string(DEVICE_ANSWER_MAX - json.size(), ' ');
    TEST_ASSERT_EQUAL_INT((int)CheckKind::Settings, (int)parse(json).kind);
    assertKind(CheckKind::Failed, json + " ");
    assertKind(CheckKind::Failed, make("[\"tide\"]", quoted(std::string(100000, '1'))));
}

void test_deep_nesting_is_failed() {
    const std::string deep = std::string(1000, '[') + std::string(1000, ']');
    assertKind(CheckKind::Failed, deep);
    assertKind(CheckKind::Failed, answer(deep));
    assertKind(CheckKind::Failed, make(deep));
}

// Whatever allocation fails, the answer is the right settings or a failure.
void test_running_out_of_memory_is_failed() {
    // The last has no screen the gauge knows, so the current ones are added.
    const std::string answers[] = {make(), make("[\"sun\"]")};
    for (const std::string& json : answers) {
        const CheckAnswer good = parse(json);
        for (bool forGood : {false, true}) {
            int failures = 0;
            for (int failAt = 0;; failAt++) {
                FailingAllocator memory(failAt, forGood);
                const CheckAnswer a = parseDeviceSettings(json.data(), json.size(), KNOWN, N, current(), &memory);
                if (a.kind == CheckKind::Settings) {
                    TEST_ASSERT_EQUAL_STRING(VERSION, a.version.c_str());
                    TEST_ASSERT_EQUAL_STRING(settingsJson(good.settings).c_str(), settingsJson(a.settings).c_str());
                } else {
                    TEST_ASSERT_EQUAL_INT((int)CheckKind::Failed, (int)a.kind);
                    TEST_ASSERT_EQUAL_STRING("", a.version.c_str());
                    failures++;
                }
                if (memory.count <= failAt) break;  // nothing was refused
            }
            TEST_ASSERT_GREATER_THAN_INT(1, failures);
        }
    }
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_request_sends_the_key_only_as_a_variable);
    RUN_TEST(test_request_asks_for_every_field_by_its_schema_name);
    RUN_TEST(test_a_key_with_quotes_cannot_change_the_request);
    RUN_TEST(test_a_full_answer_is_settings);
    RUN_TEST(test_null_without_errors_is_nothing);
    RUN_TEST(test_any_errors_is_failed);
    RUN_TEST(test_unreadable_or_shapeless_answers_are_failed);
    RUN_TEST(test_an_answer_without_a_usable_version_is_failed);
    RUN_TEST(test_an_answer_cut_off_anywhere_is_never_believed);
    RUN_TEST(test_reads_no_further_than_the_length);
    RUN_TEST(test_unknown_screens_are_dropped);
    RUN_TEST(test_with_no_known_screen_the_current_ones_stay);
    RUN_TEST(test_settings_the_gauge_cannot_accept_are_unusable);
    RUN_TEST(test_an_over_long_answer_is_not_read);
    RUN_TEST(test_deep_nesting_is_failed);
    RUN_TEST(test_running_out_of_memory_is_failed);
    return UNITY_END();
}
