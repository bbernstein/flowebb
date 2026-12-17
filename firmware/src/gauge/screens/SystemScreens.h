#pragma once
#include "../WifiSetup.h"
#include "Screen.h"

// Full screens for setup and problems, outside the rotation.
namespace SystemScreens {
void pairing(LGFX_Sprite&, const char* name, const char* pin, WifiSetup::PairState);
void settingsLink(LGFX_Sprite&, const char* title, const char* ip, const char* hostName);
void message(LGFX_Sprite&, const char* title, const char* line1, const char* line2);
}  // namespace SystemScreens
