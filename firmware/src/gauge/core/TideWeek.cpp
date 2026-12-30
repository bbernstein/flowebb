#include "TideWeek.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <utility>

namespace {

constexpr int64_t SLOT_S = WEEK_S / WEEK_SLOTS;
constexpr char MAGIC[] = "FEW1";
constexpr size_t MAGIC_LEN = 4;
constexpr size_t CRC_LEN = 4;
constexpr size_t TURN_LEN = 7;  // second, height, high
// How far the water may go the wrong way between two turns, in hundredths of a
// foot. Some stations have only highs and lows, and the backend draws a curve
// through them. Where neighbouring tides are very unequal, it goes past a turn, by
// up to about 0.34 ft in simulations. A very large, very unequal tide can exceed
// the limit, and its week then counts as incomplete.
constexpr int MAX_WRONG_WAY = 40;

int16_t hundredths(float feet) {
    // Clamped so that no height can read back as NO_HEIGHT.
    float v = std::max(-32767.0f, std::min(32767.0f, feet * 100.0f));
    return (int16_t)std::lround(v);
}

uint32_t crc32(const uint8_t* data, size_t len) {
    uint32_t crc = 0xFFFFFFFFu;
    for (size_t i = 0; i < len; i++) {
        crc ^= data[i];
        for (int bit = 0; bit < 8; bit++) crc = (crc >> 1) ^ ((crc & 1) ? 0xEDB88320u : 0);
    }
    return ~crc;
}

void put(std::string& out, uint64_t v, int bytes) {
    for (int i = 0; i < bytes; i++) out += (char)((v >> (8 * i)) & 0xFF);
}

uint64_t little(const uint8_t* p, int bytes) {
    uint64_t v = 0;
    for (int i = 0; i < bytes; i++) v |= (uint64_t)p[i] << (8 * i);
    return v;
}

// Reads fields in order. Once a read would pass the end, `ok` stays false.
struct Reader {
    const uint8_t* at;
    size_t left;
    bool ok;

    const uint8_t* take(size_t n) {
        if (!ok || n > left) {
            ok = false;
            return nullptr;
        }
        const uint8_t* p = at;
        at += n;
        left -= n;
        return p;
    }

    uint64_t get(int bytes) {
        const uint8_t* p = take(bytes);
        return p ? little(p, bytes) : 0;
    }
};

}  // namespace

int32_t weekOf(int64_t t) {
    int64_t q = t / WEEK_S;
    return (int32_t)(t % WEEK_S < 0 ? q - 1 : q);
}

bool TideWeek::complete() const {
    if (heights.size() != (size_t)WEEK_SLOTS) return false;
    // Between two turns the water only rises or only falls. Doing both means a
    // turn is missing. The time between turns can't tell: some places have one
    // tide a day.
    size_t next = 0;  // the first turn after this slot
    int low = heights[0], high = heights[0];  // since the last turn
    int rise = 0, fall = 0;
    for (size_t i = 0; i < heights.size(); i++) {
        const int h = heights[i];
        if (h == NO_HEIGHT) return false;
        bool passedTurn = false;
        while (next < turns.size() && turns[next].second <= i * SLOT_S) {
            next++;
            passedTurn = true;
        }
        if (passedTurn) {
            low = high = h;
            rise = fall = 0;
        }
        low = std::min(low, h);
        high = std::max(high, h);
        rise = std::max(rise, h - low);
        fall = std::max(fall, high - h);
        if (rise > MAX_WRONG_WAY && fall > MAX_WRONG_WAY) return false;
    }
    return true;
}

bool weekFromSeries(const TideSeries& s, int32_t week, TideWeek& out) {
    const int64_t start = week * WEEK_S;
    TideWeek w;
    w.stationId = s.stationId;
    w.week = week;
    w.fetchedAt = s.fetchedAt;
    w.offsetBefore = w.offsetAfter = offsetAt(s, start, 0);
    w.heights.assign(WEEK_SLOTS, NO_HEIGHT);
    bool any = false;
    for (int i = 0; i < WEEK_SLOTS; i++) {
        const int64_t t = start + i * SLOT_S;
        // A week holds at most one clock change.
        if (w.offsetChangeSlot == WEEK_SLOTS && offsetAt(s, t, 0) != w.offsetBefore) {
            w.offsetChangeSlot = (uint16_t)i;
            w.offsetAfter = offsetAt(s, t, 0);
        }
        const float h = heightAt(s, t);
        if (std::isnan(h)) continue;
        w.heights[i] = hundredths(h);
        any = true;
    }
    if (!any) return false;
    for (const TideTurn& t : s.turns) {
        if (weekOf(t.time) != week) continue;
        w.turns.push_back({(uint32_t)(t.time - start), hundredths(t.height), t.high});
    }
    out = std::move(w);
    return true;
}

std::string encodeWeek(const TideWeek& w) {
    std::string out(MAGIC, MAGIC_LEN);
    put(out, w.stationId.size(), 2);
    out += w.stationId;
    put(out, (uint32_t)w.week, 4);
    put(out, (uint64_t)w.fetchedAt, 8);
    put(out, (uint32_t)w.offsetBefore, 4);
    put(out, (uint32_t)w.offsetAfter, 4);
    put(out, w.offsetChangeSlot, 2);
    put(out, w.heights.size(), 2);
    for (int16_t h : w.heights) put(out, (uint16_t)h, 2);
    put(out, w.turns.size(), 2);
    for (const WeekTurn& t : w.turns) {
        put(out, t.second, 4);
        put(out, (uint16_t)t.height, 2);
        put(out, t.high ? 1 : 0, 1);
    }
    put(out, crc32(reinterpret_cast<const uint8_t*>(out.data()), out.size()), CRC_LEN);
    return out;
}

bool decodeWeek(const uint8_t* data, size_t len, TideWeek& out) {
    if (len < MAGIC_LEN + CRC_LEN || std::memcmp(data, MAGIC, MAGIC_LEN) != 0) return false;
    const size_t body = len - CRC_LEN;
    if (little(data + body, CRC_LEN) != crc32(data, body)) return false;

    // The counts are checked against the bytes left before anything is allocated.
    Reader r = {data + MAGIC_LEN, body - MAGIC_LEN, true};
    TideWeek w;
    const size_t idLen = (size_t)r.get(2);
    const uint8_t* id = r.take(idLen);
    if (!id) return false;
    w.stationId.assign(reinterpret_cast<const char*>(id), idLen);
    w.week = (int32_t)r.get(4);
    w.fetchedAt = (int64_t)r.get(8);
    w.offsetBefore = (int32_t)r.get(4);
    w.offsetAfter = (int32_t)r.get(4);
    w.offsetChangeSlot = (uint16_t)r.get(2);
    if (r.get(2) != WEEK_SLOTS) return false;
    w.heights.resize(WEEK_SLOTS);
    for (int16_t& h : w.heights) h = (int16_t)r.get(2);
    const size_t turns = (size_t)r.get(2);
    if (!r.ok || r.left != turns * TURN_LEN) return false;
    w.turns.resize(turns);
    for (WeekTurn& t : w.turns) {
        t.second = (uint32_t)r.get(4);
        t.height = (int16_t)r.get(2);
        t.high = r.get(1) != 0;
    }
    out = std::move(w);
    return true;
}

TideSeries seriesFromWeeks(const std::vector<TideWeek>& weeks, int64_t from, int64_t to) {
    TideSeries s;
    if (weeks.empty()) return s;
    s.stationId = weeks.front().stationId;
    std::vector<const TideWeek*> ordered;
    for (const TideWeek& w : weeks) {
        if (w.stationId == s.stationId) ordered.push_back(&w);
    }
    std::sort(ordered.begin(), ordered.end(), [](const TideWeek* a, const TideWeek* b) { return a->week < b->week; });

    for (const TideWeek* w : ordered) {
        const int64_t start = w->week * WEEK_S;
        s.fetchedAt = std::max(s.fetchedAt, w->fetchedAt);
        for (size_t i = 0; i < w->heights.size(); i++) {
            const int64_t t = start + (int64_t)i * SLOT_S;
            if (w->heights[i] == NO_HEIGHT || t < from || t > to) continue;
            const int32_t offset = i < w->offsetChangeSlot ? w->offsetBefore : w->offsetAfter;
            s.points.push_back({t, w->heights[i] / 100.0f, offset});
        }
        for (const WeekTurn& turn : w->turns) {
            const int64_t t = start + turn.second;
            if (t < from || t > to) continue;
            const int32_t offset = turn.second / SLOT_S < w->offsetChangeSlot ? w->offsetBefore : w->offsetAfter;
            s.turns.push_back({t, turn.height / 100.0f, turn.high, offset});
        }
    }
    return s;
}
