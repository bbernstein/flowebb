#pragma once
#include "Screen.h"

// The moon as it is now, with nothing else on the screen.
class MoonScreen : public Screen {
public:
    ScreenInfo info() const override;
    bool ready(const ScreenContext&) const override;
    void draw(LGFX_Sprite&, const ScreenContext&) const override;
    // It changes slowly, and every pixel is computed.
    uint32_t redrawMs() const override { return 60000; }
};
