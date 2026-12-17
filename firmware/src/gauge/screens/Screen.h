#pragma once
#define LGFX_USE_V1
#include <LovyanGFX.hpp>

#include <cstdint>
#include <vector>

#include "../core/GaugeSettings.h"
#include "../core/TideSeries.h"

struct ScreenContext {
    int64_t now;  // Unix seconds; near 0 until the clock is set
    const TideSeries& tides;
    const GaugeSettings& settings;
};

inline bool clockSet(int64_t now) { return now > 1700000000; }

// Something the gauge can show in its rotation. To add one, write a class and
// list it in Screen.cpp; the settings page picks it up from there.
class Screen {
public:
    virtual ScreenInfo info() const = 0;
    virtual bool ready(const ScreenContext&) const = 0;
    // Called only when ready.
    virtual void draw(LGFX_Sprite&, const ScreenContext&) const = 0;
    virtual uint32_t redrawMs() const { return 1000; }
};

constexpr int MAX_SCREENS = 8;
Screen* const* allScreens(int& count);
std::vector<ScreenInfo> screenInfos();  // the same list, as settings know it
