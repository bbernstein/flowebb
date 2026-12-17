#include "TideScreen.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <string>

#include "../core/ChartMath.h"
#include "Draw.h"

namespace {
const int CHART_TOP = 88, CHART_BOTTOM = 160;
const uint32_t C_PAST = 0x12405Au, C_AHEAD = 0x1C7FA6u, C_LINE = 0x8FE3FFu;
}  // namespace

ScreenInfo TideScreen::info() const { return {"tide", "Tide chart"}; }

bool TideScreen::ready(const ScreenContext& ctx) const { return coversNow(ctx.tides, ctx.now); }

void TideScreen::draw(LGFX_Sprite& canvas, const ScreenContext& ctx) const {
    const TideSeries& tides = ctx.tides;
    const int64_t now = ctx.now;
    canvas.fillScreen(rgb(C_BG));
    const float level = heightAt(tides, now);
    if (std::isnan(level)) return;  // never show a made-up tide

    float heights[SCREEN];
    float lo = level, hi = level;
    for (int x = 0; x < SCREEN; x++) {
        heights[x] = heightAt(tides, timeForX(x, now));
        if (std::isnan(heights[x])) continue;
        lo = std::min(lo, heights[x]);
        hi = std::max(hi, heights[x]);
    }

    int lastY = -1;
    for (int x = 0; x < SCREEN; x++) {
        if (std::isnan(heights[x])) {
            lastY = -1;
            continue;
        }
        int y = yForHeight(heights[x], lo, hi, CHART_TOP, CHART_BOTTOM);
        int floorY = std::min(CENTER + visibleHalfHeight(x), CHART_BOTTOM + 14);
        if (floorY > y) canvas.drawFastVLine(x, y, floorY - y, rgb(x < CENTER ? C_PAST : C_AHEAD));
        if (lastY >= 0) {
            canvas.drawLine(x - 1, lastY, x, y, rgb(C_LINE));
            canvas.drawLine(x - 1, lastY + 1, x, y + 1, rgb(C_LINE));
        }
        lastY = y;
    }

    for (const TideTurn& turn : tides.turns) {
        int x = xForTime(turn.time, now);
        if (x < 26 || x > SCREEN - 26) continue;  // the glass curves away here
        int y = yForHeight(turn.height, lo, hi, CHART_TOP, CHART_BOTTOM);
        canvas.fillCircle(x, y, 3, rgb(C_TEXT));
        if (std::abs(x - CENTER) < 24) continue;  // leave room for the now marker
        drawText(canvas, clockText(turn.time, turn.offset).c_str(), x, turn.high ? y - 11 : y + 11,
                 &fonts::Font2, C_TEXT);
    }

    int nowY = yForHeight(level, lo, hi, CHART_TOP, CHART_BOTTOM);
    canvas.drawFastVLine(CENTER, CHART_TOP - 8, CHART_BOTTOM + 22 - CHART_TOP, rgb(C_NOW));
    canvas.fillCircle(CENTER, nowY, 6, rgb(C_BG));
    canvas.fillCircle(CENTER, nowY, 5, rgb(C_NOW));

    const int32_t offset = offsetAt(tides, now, ctx.settings.station.timeZoneOffset);
    drawText(canvas, clockText(now, offset).c_str(), CENTER, 22, &fonts::FreeSans9pt7b,
             isStale(tides, now) ? C_NOW : C_DIM);
    const std::string levelText = heightText(level);
    drawText(canvas, levelText.c_str(), CENTER - 8, 52, &fonts::FreeSansBold18pt7b, C_TEXT);
    int ax = CENTER - 8 + canvas.textWidth(levelText.c_str()) / 2 + 14;
    if (isRising(tides, now)) {
        canvas.fillTriangle(ax - 8, 59, ax + 8, 59, ax, 44, rgb(C_LINE));
    } else {
        canvas.fillTriangle(ax - 8, 45, ax + 8, 45, ax, 60, rgb(C_LINE));
    }

    int next = nextTurn(tides, now);
    if (next >= 0) {
        const TideTurn& turn = tides.turns[next];
        const std::string when = (turn.high ? "High " : "Low ") + clockText(turn.time, turn.offset);
        drawText(canvas, when.c_str(), CENTER, 192, &fonts::FreeSansBold9pt7b, C_TEXT);
        drawText(canvas, heightText(turn.height).c_str(), CENTER, 213, &fonts::FreeSans9pt7b, C_DIM);
    }
}
