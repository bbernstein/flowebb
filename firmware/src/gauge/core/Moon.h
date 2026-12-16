#pragma once
// Moon phase, distance and per-pixel lighting for the gauge. A port of
// web/src/utils/moon.ts (Meeus ch. 47, 48 and 25), so the gauge and the website
// agree. No Arduino includes, so it runs in the native tests.
#include <cstdint>

// A new or full moon closer than this (geocentric km) is a near, "king tide" moon.
constexpr double NEAR_MOON_KM = 365000;

struct MoonNow {
    double fraction;    // illuminated fraction, 0..1
    double phase;       // 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter
    double distanceKm;  // geocentric Earth-Moon distance
};

MoonNow moonAt(int64_t unixSeconds);

// How lit a pixel is, 0..1. x right, y down, from the disc center; about 1 px of
// smoothing at the terminator. mirrored = southern hemisphere. This is the
// lighting only; combine with discCoverage() for the disc edge.
float moonLight(float x, float y, float radius, const MoonNow& m, bool mirrored);

// How much of a pixel is inside the disc, 0..1, with about 1 px of smoothing.
float discCoverage(float x, float y, float radius);
