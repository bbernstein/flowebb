#pragma once
// Pure chart math for the round 240x240 screen. No Arduino includes, so it
// runs in the native tests.
#include <cmath>
#include <cstdint>

constexpr int SCREEN = 240;
constexpr int CENTER = SCREEN / 2;
constexpr int64_t HALF_WINDOW_S = 12 * 3600;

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
