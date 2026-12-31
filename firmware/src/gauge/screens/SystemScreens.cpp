#include "SystemScreens.h"

#include <cstdio>

#include "../core/ChartMath.h"
#include "Draw.h"

namespace SystemScreens {

void pairing(LGFX_Sprite& canvas, const char* name, const char* pin, WifiSetup::PairState state) {
    const char* status = state == WifiSetup::PairState::Joining   ? "Joining Wi-Fi"
                         : state == WifiSetup::PairState::Refused ? "Wi-Fi failed"
                                                                  : "Scan to set up";
    char qr[120];
    snprintf(qr, sizeof(qr), "{\"ver\":\"v1\",\"name\":\"%s\",\"pop\":\"%s\",\"transport\":\"ble\"}", name, pin);
    canvas.fillScreen(rgb(C_BG));
    drawText(canvas, status, CENTER, 24, &fonts::FreeSans9pt7b, C_TEXT);
    canvas.fillRect(50, 40, 140, 140, TFT_WHITE);
    canvas.qrcode(qr, 56, 46, 128, 5);
    drawText(canvas, name, CENTER, 193, &fonts::FreeSans9pt7b, C_DIM);
    drawText(canvas, pin, CENTER, 215, &fonts::FreeSansBold12pt7b, C_NOW);
}

void settingsLink(LGFX_Sprite& canvas, const char* title, const char* code, const char* address,
                  const char* hostName) {
    // 4 px modules and a white margin of 4 modules, which phones need. The
    // website link makes 29x29 modules, exactly 116 px. The gauge's own address
    // makes 25x25, centered in the same space. The square leaves so little of
    // the round screen that the lines around it can't be larger or further out.
    const int modules = 116, margin = 16, square = modules + 2 * margin;
    const int x = CENTER - square / 2, y = 38;
    char line[48];
    canvas.fillScreen(rgb(C_BG));
    drawText(canvas, title, CENTER, 26, &fonts::Font2, C_TEXT);
    canvas.fillRect(x, y, square, square, TFT_WHITE);
    canvas.qrcode(code, x + margin, y + margin, modules, 2);
    drawText(canvas, address, CENTER, 197, &fonts::FreeSans9pt7b, C_NOW);
    snprintf(line, sizeof(line), "%s.local", hostName);
    drawText(canvas, line, CENTER, 211, &fonts::Font2, C_DIM);
}

void message(LGFX_Sprite& canvas, const char* title, const char* line1, const char* line2) {
    canvas.fillScreen(rgb(C_BG));
    drawText(canvas, title, CENTER, 96, &fonts::FreeSansBold12pt7b, C_TEXT);
    drawText(canvas, line1, CENTER, 130, &fonts::FreeSans9pt7b, C_DIM);
    drawText(canvas, line2, CENTER, 154, &fonts::FreeSans9pt7b, C_DIM);
}

}  // namespace SystemScreens
