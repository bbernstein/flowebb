#include "MoonPicture.h"

#include <cmath>

namespace {

const uint32_t BACKGROUND = 0x15171B, DARK = 0x2A2C31, LIT = 0xEFE9DA, NEAR_GLOW = 0xFFAA46;
const float NEAR_STRENGTH = 0.75f, FAINT_STRENGTH = 0.18f;

// `amount` 0 gives a, 1 gives b.
uint32_t mix(uint32_t a, uint32_t b, float amount) {
    uint32_t out = 0;
    for (int shift = 0; shift <= 16; shift += 8) {
        float ca = static_cast<float>(a >> shift & 0xFF);
        float cb = static_cast<float>(b >> shift & 0xFF);
        out |= static_cast<uint32_t>(ca + (cb - ca) * amount + 0.5f) << shift;
    }
    return out;
}

// 1 at the disc's edge, 0 at the edge of the glass.
float glowFade(float x, float y) {
    float fade = (GLASS_RADIUS - std::sqrt(x * x + y * y)) / (GLASS_RADIUS - MOON_RADIUS);
    return fade < 0 ? 0 : (fade > 1 ? 1 : fade);
}

}  // namespace

uint32_t moonPixel(float x, float y, const MoonNow& m, bool mirrored) {
    const float coverage = discCoverage(x, y, MOON_RADIUS);
    uint32_t around = BACKGROUND;
    if (coverage < 1) {
        const bool near = m.distanceKm < NEAR_MOON_KM;
        around = mix(BACKGROUND, near ? NEAR_GLOW : LIT,
                     glowFade(x, y) * (near ? NEAR_STRENGTH : FAINT_STRENGTH));
        if (coverage <= 0) return around;
    }
    const uint32_t disc = mix(DARK, LIT, moonLight(x, y, MOON_RADIUS, m, mirrored));
    return mix(around, disc, coverage);
}
