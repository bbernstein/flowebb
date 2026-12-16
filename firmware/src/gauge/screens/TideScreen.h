#pragma once
#include "Screen.h"

// The tide from 12 hours ago to 12 hours ahead, with now in the center.
class TideScreen : public Screen {
public:
    ScreenInfo info() const override;
    bool ready(const ScreenContext&) const override;
    void draw(LGFX_Sprite&, const ScreenContext&) const override;
};
