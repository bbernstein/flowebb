#pragma once
// Pure chart math for the round 240x240 screen. No Arduino includes, so it
// runs in the native tests.
#include <cmath>
#include <cstdint>

constexpr int SCREEN = 240;
constexpr int CENTER = SCREEN / 2;
constexpr int64_t HALF_WINDOW_S = 12 * 3600;

struct TidePoint {
    int64_t time;  // Unix seconds
    float height;  // feet
};

struct TideTurn {
    int64_t time;
    float height;
    bool high;
};

// Now is always the center column; 12 hours reaches either edge.
inline int xForTime(int64_t t, int64_t now) {
    return CENTER + (int)std::lround((double)(t - now) * CENTER / HALF_WINDOW_S);
}

inline int64_t timeForX(int x, int64_t now) {
    return now + (int64_t)(x - CENTER) * HALF_WINDOW_S / CENTER;
}

// Highest water maps to `top`, lowest to `bottom`. A flat range maps midway.
inline int yForHeight(float h, float lo, float hi, int top, int bottom) {
    if (!(hi > lo)) return (top + bottom) / 2;
    return bottom - (int)std::lround((h - lo) / (hi - lo) * (bottom - top));
}

// Half the height of the visible column at x on the round glass.
inline int visibleHalfHeight(int x) {
    int dx = x - CENTER;
    int sq = CENTER * CENTER - dx * dx;
    return sq <= 0 ? 0 : (int)std::sqrt((double)sq);
}

// Linear interpolation over time-sorted points; NAN outside the data.
inline float heightAt(const TidePoint* p, int n, int64_t t) {
    if (n < 1 || t < p[0].time || t > p[n - 1].time) return NAN;
    int lo = 0, hi = n - 1;
    while (hi - lo > 1) {
        int mid = (lo + hi) / 2;
        (p[mid].time <= t ? lo : hi) = mid;
    }
    if (p[hi].time == p[lo].time) return p[lo].height;
    double f = (double)(t - p[lo].time) / (double)(p[hi].time - p[lo].time);
    return p[lo].height + (float)(f * (p[hi].height - p[lo].height));
}

// Index of the first high/low after `now` in time-sorted turns, or -1.
inline int nextTurn(const TideTurn* turns, int n, int64_t now) {
    for (int i = 0; i < n; i++) {
        if (turns[i].time > now) return i;
    }
    return -1;
}

// Rising when the next turn is a high. With no turn left, compare heights.
inline bool isRising(const TidePoint* p, int n, const TideTurn* turns, int nTurns, int64_t now) {
    int i = nextTurn(turns, nTurns, now);
    if (i >= 0) return turns[i].high;
    return heightAt(p, n, now) > heightAt(p, n, now - 360);
}

// True when the data covers the whole 24 hours drawn around `now`.
inline bool coversWindow(const TidePoint* p, int n, int64_t now) {
    return n > 1 && p[0].time <= now - HALF_WINDOW_S && p[n - 1].time >= now + HALF_WINDOW_S;
}
