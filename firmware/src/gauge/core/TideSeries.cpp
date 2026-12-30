#include "TideSeries.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <utility>

namespace {

constexpr int64_t HOUR = 3600;
constexpr int64_t DAY = 86400;
// Points normally come every 6 minutes. The API can leave out a whole day, and
// a line drawn across that would look like a real tide.
constexpr int64_t MAX_GAP = 30 * 60;

// Days since 1970-01-01 for a civil date (Howard Hinnant's algorithm).
// timegm is missing on the device, so dates are converted by arithmetic.
int64_t daysFromCivil(int64_t y, int m, int d) {
    y -= m <= 2;
    int64_t era = (y >= 0 ? y : y - 399) / 400;
    int64_t yoe = y - era * 400;
    int64_t doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
    int64_t doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    return era * 146097 + doe - 719468;
}

void civilFromDays(int64_t z, int64_t& y, int& m, int& d) {
    z += 719468;
    int64_t era = (z >= 0 ? z : z - 146096) / 146097;
    int64_t doe = z - era * 146097;
    int64_t yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    int64_t doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    int64_t mp = (5 * doy + 2) / 153;
    d = (int)(doy - (153 * mp + 2) / 5 + 1);
    m = (int)(mp < 10 ? mp + 3 : mp - 9);
    y = yoe + era * 400 + (m <= 2);
}

int64_t floorDiv(int64_t a, int64_t b) {
    int64_t q = a / b;
    return (a % b != 0 && ((a < 0) != (b < 0))) ? q - 1 : q;
}

// "YYYY-MM-DDTHH:MM:SS" read as if it were UTC. False if malformed.
bool parseLocal(const char* s, int64_t& out) {
    int y, mo, d, h, mi, se;
    char tail;
    if (sscanf(s, "%4d-%2d-%2dT%2d:%2d:%2d%c", &y, &mo, &d, &h, &mi, &se, &tail) < 6) return false;
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 60) return false;
    out = daysFromCivil(y, mo, d) * DAY + h * HOUR + mi * 60 + se;
    return true;
}

// Reads the timestamp (ms) and localTime of an entry into seconds and offset.
bool readTime(JsonObjectConst e, int64_t& time, int32_t& offset) {
    JsonVariantConst ts = e["timestamp"];
    JsonVariantConst lt = e["localTime"];
    if (!ts.is<int64_t>() || !lt.is<const char*>()) return false;
    time = floorDiv(ts.as<int64_t>(), 1000);
    int64_t local;
    if (!parseLocal(lt.as<const char*>(), local)) return false;
    int64_t diff = local - time;
    // The station zone is a multiple of 15 minutes; this absorbs rounding.
    offset = (int32_t)(floorDiv(diff + 450, 900) * 900);
    return true;
}

// Generic lambdas need C++14, which the device build does not enable.
template <typename T>
void sortUnique(std::vector<T>& v) {
    std::stable_sort(v.begin(), v.end(), [](const T& a, const T& b) { return a.time < b.time; });
    v.erase(std::unique(v.begin(), v.end(), [](const T& a, const T& b) { return a.time == b.time; }), v.end());
}

}  // namespace

ParseResult parseTides(const char* json, size_t len, const std::string& stationId, int64_t now,
                       TideSeries& out, ArduinoJson::Allocator* alloc) {
    JsonDocument doc(alloc ? alloc : ArduinoJson::detail::DefaultAllocator::instance());
    if (deserializeJson(doc, json, len)) return ParseResult::BadJson;
    if (!doc.is<JsonObject>()) return ParseResult::BadJson;
    JsonVariantConst tides = doc["data"]["tides"];
    if (!doc["errors"].isNull() || !tides.is<JsonObjectConst>()) return ParseResult::ApiError;

    TideSeries s;
    for (JsonVariantConst v : tides["predictions"].as<JsonArrayConst>()) {
        JsonObjectConst e = v.as<JsonObjectConst>();
        TidePoint p;
        if (e.isNull() || !e["height"].is<float>() || !readTime(e, p.time, p.offset)) continue;
        p.height = e["height"].as<float>();
        s.points.push_back(p);
    }
    for (JsonVariantConst v : tides["extremes"].as<JsonArrayConst>()) {
        JsonObjectConst e = v.as<JsonObjectConst>();
        TideTurn t;
        if (e.isNull() || !e["height"].is<float>() || !e["type"].is<const char*>()) continue;
        std::string type = e["type"].as<const char*>();
        if (type != "HIGH" && type != "LOW") continue;
        if (!readTime(e, t.time, t.offset)) continue;
        t.high = type == "HIGH";
        t.height = e["height"].as<float>();
        s.turns.push_back(t);
    }

    // The interface promises ascending, unique times whatever the API sent.
    sortUnique(s.points);
    sortUnique(s.turns);

    if (s.points.size() < 2) return ParseResult::NoData;
    // An all-zero line with no highs or lows is what an empty station returns.
    bool allZero = std::all_of(s.points.begin(), s.points.end(), [](const TidePoint& p) { return p.height == 0.0f; });
    if (allZero && s.turns.empty()) return ParseResult::NoData;

    s.stationId = stationId;
    s.fetchedAt = now;
    out = std::move(s);
    return ParseResult::Ok;
}

float heightAt(const TideSeries& s, int64_t t) {
    const auto& p = s.points;
    if (p.empty() || t < p.front().time || t > p.back().time) return NAN;
    auto hi = std::lower_bound(p.begin(), p.end(), t, [](const TidePoint& a, int64_t v) { return a.time < v; });
    if (hi->time == t) return hi->height;
    auto lo = hi - 1;
    if (hi->time - lo->time > MAX_GAP) return NAN;
    double f = (double)(t - lo->time) / (double)(hi->time - lo->time);
    return lo->height + (float)(f * (hi->height - lo->height));
}

int nextTurn(const TideSeries& s, int64_t now) {
    for (size_t i = 0; i < s.turns.size(); i++) {
        if (s.turns[i].time > now) return (int)i;
    }
    return -1;
}

bool isRising(const TideSeries& s, int64_t now) {
    int i = nextTurn(s, now);
    if (i >= 0) return s.turns[i].high;
    // Past the last known turn the water is heading away from it.
    if (!s.turns.empty()) return !s.turns.back().high;
    return heightAt(s, now) > heightAt(s, now - 360);  // false if either is NAN
}

bool coversNow(const TideSeries& s, int64_t now) { return !std::isnan(heightAt(s, now)); }

int32_t offsetAt(const TideSeries& s, int64_t t, int32_t fallback) {
    const auto& p = s.points;
    if (p.empty()) return fallback;
    auto hi = std::lower_bound(p.begin(), p.end(), t, [](const TidePoint& a, int64_t v) { return a.time < v; });
    if (hi == p.begin()) return hi->offset;
    if (hi == p.end()) return p.back().offset;
    auto lo = hi - 1;
    return (t - lo->time <= hi->time - t) ? lo->offset : hi->offset;
}

bool needsRefresh(const TideSeries& s, const std::string& stationId, int64_t now) {
    if (s.fetchedAt == 0 || s.stationId != stationId) return true;
    int64_t age = now - s.fetchedAt;
    // Negative when the clock was set back, so the real age is unknown.
    if (age < 0 || age >= 12 * HOUR) return true;
    // A short or patchy answer resets the retry backoff, so wait 15 minutes before
    // asking again or the device would request tides on every loop pass.
    return age >= 15 * 60 && (!coversNow(s, now) || s.points.back().time < now + 13 * HOUR);
}

bool isStale(const TideSeries& s, int64_t now) { return now - s.fetchedAt > 30 * DAY; }

std::string stationLocalIso(int64_t t, int32_t offset) {
    int64_t local = t + offset;
    int64_t days = floorDiv(local, DAY);
    int64_t secs = local - days * DAY;
    int64_t y;
    int m, d;
    civilFromDays(days, y, m, d);
    char buf[32];
    snprintf(buf, sizeof buf, "%04d-%02d-%02dT%02d:%02d:%02d", (int)y, m, d, (int)(secs / HOUR),
             (int)(secs % HOUR / 60), (int)(secs % 60));
    return buf;
}

std::string clockText(int64_t t, int32_t offset) {
    int64_t local = t + offset;
    int64_t secs = local - floorDiv(local, DAY) * DAY;
    int h = (int)(secs / HOUR), m = (int)(secs % HOUR / 60);
    int h12 = h % 12 == 0 ? 12 : h % 12;
    char buf[16];
    snprintf(buf, sizeof buf, "%d:%02d%s", h12, m, h < 12 ? "am" : "pm");
    return buf;
}

std::string heightText(float feet) {
    if (std::isnan(feet)) return "";
    if (feet < 0 && feet > -0.05f) feet = 0;  // would print as "-0.0"
    char buf[48];
    snprintf(buf, sizeof buf, "%.1f ft", feet);
    return buf;
}

std::string tidesRequestBody(const std::string& stationId, int64_t now, int32_t offset) {
    // The ID goes in as a variable so it can never alter the query text.
    JsonDocument doc;
    doc["operationName"] = "GetTides";
    JsonObject vars = doc["variables"].to<JsonObject>();
    vars["stationId"] = stationId;
    vars["startDateTime"] = stationLocalIso(now - 13 * HOUR, offset);
    vars["endDateTime"] = stationLocalIso(now + 49 * HOUR, offset);
    doc["query"] =
        "query GetTides($stationId: ID!, $startDateTime: String!, $endDateTime: String!) {"
        " tides(stationId: $stationId, startDateTime: $startDateTime, endDateTime: $endDateTime) {"
        " predictions { timestamp localTime height }"
        " extremes { type timestamp localTime height } } }";
    std::string body;
    serializeJson(doc, body);
    return body;
}
