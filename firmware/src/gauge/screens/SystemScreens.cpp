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

void settingsLink(LGFX_Sprite& canvas, const char* title, const char* ip, const char* hostName) {
    char line[48];
    canvas.fillScreen(rgb(C_BG));
    drawText(canvas, title, CENTER, 38, &fonts::FreeSans9pt7b, C_TEXT);
    snprintf(line, sizeof(line), "http://%s/", ip);
    // 4 px modules and a white margin of nearly 4 modules, which phones need.
    canvas.fillRect(56, 52, 128, 128, TFT_WHITE);
    canvas.qrcode(line, 64, 60, 112, 2);
    drawText(canvas, ip, CENTER, 193, &fonts::FreeSans9pt7b, C_NOW);
    snprintf(line, sizeof(line), "%s.local", hostName);
    drawText(canvas, line, CENTER, 212, &fonts::Font2, C_DIM);
}

void message(LGFX_Sprite& canvas, const char* title, const char* line1, const char* line2) {
    canvas.fillScreen(rgb(C_BG));
    drawText(canvas, title, CENTER, 96, &fonts::FreeSansBold12pt7b, C_TEXT);
    drawText(canvas, line1, CENTER, 130, &fonts::FreeSans9pt7b, C_DIM);
    drawText(canvas, line2, CENTER, 154, &fonts::FreeSans9pt7b, C_DIM);
}

}  // namespace SystemScreens
