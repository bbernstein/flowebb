#pragma once
// Tide data for the gauge: parsing the API answer and the questions the screen
// asks of it. No Arduino includes, so it runs in the native tests.
#include <ArduinoJson.h>

#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

struct TidePoint {
    int64_t time;    // Unix seconds, UTC
    float height;    // feet
    int32_t offset;  // station's UTC offset in seconds at this time
};

struct TideTurn {
    int64_t time;
    float height;
    bool high;
    int32_t offset;
};

struct TideSeries {
    std::string stationId;
    std::vector<TidePoint> points;  // ascending
    std::vector<TideTurn> turns;    // ascending
    int64_t fetchedAt = 0;          // 0 = never
};

// ApiError: the API answered with an error. NoAnswer: nothing answered at all.
enum class ParseResult { Ok, BadJson, ApiError, NoData, NoAnswer };

// FlowEbb itself answered, with tides or without. An answer that can't be read
// may come from something else, such as a Wi-Fi login page.
bool isContact(ParseResult);

// Days since 1970-01-01 for a civil date, and back (Howard Hinnant's
// algorithm). timegm is missing on the device, so dates are converted by
// arithmetic.
int64_t daysFromCivil(int64_t y, int m, int d);
void civilFromDays(int64_t z, int64_t& y, int& m, int& d);

// Fills `out` only on Ok; otherwise leaves it untouched. `alloc` lets the
// device keep the JSON document in PSRAM; null uses the default heap.
ParseResult parseTides(const char* json, size_t len, const std::string& stationId, int64_t now,
                       TideSeries& out, ArduinoJson::Allocator* alloc = nullptr);

float heightAt(const TideSeries&, int64_t t);  // NAN outside the data or in a hole in it
int nextTurn(const TideSeries&, int64_t now);  // index of first turn after now, or -1
bool isRising(const TideSeries&, int64_t now);
bool coversNow(const TideSeries&, int64_t now);  // the height now is known
int32_t offsetAt(const TideSeries&, int64_t t, int32_t fallback);  // nearest point's offset

bool isStale(const TideSeries&, int64_t now);  // fetched over 30 days ago

std::string stationLocalIso(int64_t t, int32_t offset);  // "2026-12-16T16:54:00"
std::string clockText(int64_t t, int32_t offset);        // "4:54pm", "12:05am"
std::string heightText(float feet);                      // "3.2 ft"; "" for NAN
// Asks for the tides in [from, to]. `offset` turns both into station time.
std::string tidesRequestBody(const std::string& stationId, int64_t from, int64_t to, int32_t offset);
