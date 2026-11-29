#include "TideExtreme.h"

#include <cmath>
#include <cstring>

bool parseApiExtreme(double timestampMs, double height, const char* typeJson,
                     TideExtreme& out) {
    if (!std::isfinite(timestampMs) || !std::isfinite(height) || typeJson == nullptr) {
        return false;
    }
    // Range-check before the cast: an out-of-range double-to-integer cast is
    // undefined behavior, and the ESP32's time_t is 32-bit.
    const double seconds = timestampMs / 1000.0;
    if (!(seconds >= 1.0 && seconds < 2147483648.0)) return false;

    bool isHigh;
    if (std::strcmp(typeJson, "\"HIGH\"") == 0) {
        isHigh = true;
    } else if (std::strcmp(typeJson, "\"LOW\"") == 0) {
        isHigh = false;
    } else {
        return false;  // null, empty, or an unknown type: do not guess
    }
    out.timestamp = (time_t)seconds;
    out.height = (float)height;
    out.isHigh = isHigh;
    return true;
}

int splitTideExtremes(const TideExtreme* all, int count, time_t now,
                      TideExtreme& lastPast, TideExtreme* future, int maxFuture) {
    lastPast = TideExtreme{0, 0.0f, false};
    int numFuture = 0;
    for (int i = 0; all != nullptr && i < count; i++) {
        const TideExtreme& e = all[i];
        if (e.timestamp <= now) {
            if (!hasTimestamp(lastPast) || e.timestamp > lastPast.timestamp) {
                lastPast = e;
            }
            continue;
        }
        // Insert in ascending order, keeping the earliest maxFuture.
        int pos = numFuture;
        while (pos > 0 && future[pos - 1].timestamp > e.timestamp) pos--;
        if (pos > 0 && future[pos - 1].timestamp == e.timestamp) continue;  // duplicate
        if (pos >= maxFuture) continue;
        int last = (numFuture < maxFuture) ? numFuture : maxFuture - 1;
        for (int j = last; j > pos; j--) future[j] = future[j - 1];
        future[pos] = e;
        if (numFuture < maxFuture) numFuture++;
    }
    return numFuture;
}

bool isValidSavedExtremeCount(double saved, int arrayLen, int maxExtremes) {
    if (!std::isfinite(saved) || saved < 0 || saved != std::floor(saved)) {
        return false;
    }
    if (arrayLen < 0 || maxExtremes < 0) return false;
    int limit = arrayLen < maxExtremes ? arrayLen : maxExtremes;
    return saved <= limit;
}

bool isValidSavedEpoch(double sec) {
    return std::isfinite(sec) && sec >= -86400.0 && sec <= 2147483647.0 - 86400.0;
}

bool applyTideExtremes(const TideExtreme* parsed, int count, time_t now,
                       TideExtreme& current, TideExtreme* extremes,
                       int& numExtremes, int maxExtremes) {
    // Split into a temporary first. It is static (about 1 KB) to keep it off
    // the small loop-task stack; the device calls this from one task only.
    static const int kMaxBuffer = 64;
    static TideExtreme future[kMaxBuffer];
    if (maxExtremes > kMaxBuffer) maxExtremes = kMaxBuffer;
    TideExtreme lastPast;
    int numFuture = splitTideExtremes(parsed, count, now, lastPast, future, maxExtremes);
    if (numFuture == 0) return false;

    current = lastPast;
    for (int i = 0; i < numFuture; i++) extremes[i] = future[i];
    numExtremes = numFuture;
    return true;
}
