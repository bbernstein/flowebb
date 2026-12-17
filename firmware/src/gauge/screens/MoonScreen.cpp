#include "MoonScreen.h"

#include "../core/ChartMath.h"
#include "../core/MoonPicture.h"
#include "Draw.h"

ScreenInfo MoonScreen::info() const { return {"moon", "Moon"}; }

bool MoonScreen::ready(const ScreenContext& ctx) const { return clockSet(ctx.now); }

void MoonScreen::draw(LGFX_Sprite& canvas, const ScreenContext& ctx) const {
    const MoonNow moon = moonAt(ctx.now);
    const bool mirrored = ctx.settings.southern();
    for (int py = 0; py < SCREEN; py++) {
        for (int px = 0; px < SCREEN; px++) {
            // Pixel centers, so the disc is centered on the 240 px glass.
            const uint32_t color = moonPixel(px + 0.5f - CENTER, py + 0.5f - CENTER, moon, mirrored);
            canvas.drawPixel(px, py, rgb(color));
        }
    }
}
