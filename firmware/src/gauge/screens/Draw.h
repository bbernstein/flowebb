#pragma once
// Colors and text shared by the tide and system screens.
#define LGFX_USE_V1
#include <LovyanGFX.hpp>

#include <cstdint>

constexpr uint32_t C_BG = 0x06121Fu, C_TEXT = 0xFFFFFFu, C_DIM = 0x93A9B8u, C_NOW = 0xFFC247u;

inline uint16_t rgb(uint32_t c) { return lgfx::color565(c >> 16, c >> 8 & 0xFF, c & 0xFF); }

// Centered on x, y.
inline void drawText(LGFX_Sprite& canvas, const char* s, int x, int y, const lgfx::IFont* font, uint32_t color) {
    canvas.setFont(font);
    canvas.setTextDatum(textdatum_t::middle_center);
    canvas.setTextColor(rgb(color));
    canvas.drawString(s, x, y);
}
