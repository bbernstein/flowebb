#pragma once
#include "../WifiSetup.h"
#include "Screen.h"

// Full screens for setup and problems, outside the rotation.
namespace SystemScreens {
void pairing(LGFX_Sprite&, const char* name, const char* pin, WifiSetup::PairState);
// `code` is the text of the QR code, 49 characters at most. `address` is a line
// of text for reaching the gauge's own page.
void settingsLink(LGFX_Sprite&, const char* title, const char* code, const char* address, const char* hostName);
void message(LGFX_Sprite&, const char* title, const char* line1, const char* line2);
}  // namespace SystemScreens
