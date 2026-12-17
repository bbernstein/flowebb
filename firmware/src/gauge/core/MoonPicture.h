#pragma once
// The color of each pixel of the moon screen: disc, lit part and glow. No
// Arduino includes, so it runs in the native tests.
#include <cstdint>

#include "Moon.h"

constexpr float MOON_RADIUS = 96;
constexpr float GLASS_RADIUS = 120;

// 0xRRGGBB at x right, y down, in pixels from the center of the glass.
// mirrored = southern hemisphere.
uint32_t moonPixel(float x, float y, const MoonNow& m, bool mirrored);
