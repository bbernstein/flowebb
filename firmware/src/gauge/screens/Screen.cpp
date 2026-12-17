#include "Screen.h"

#include "MoonScreen.h"
#include "TideScreen.h"

static TideScreen tideScreen;
static MoonScreen moonScreen;

// The only list to edit when adding a screen.
static Screen* const SCREENS[] = {&tideScreen, &moonScreen};

static const int SCREEN_COUNT = sizeof(SCREENS) / sizeof(SCREENS[0]);
static_assert(SCREEN_COUNT <= MAX_SCREENS, "raise MAX_SCREENS");

Screen* const* allScreens(int& count) {
    count = SCREEN_COUNT;
    return SCREENS;
}

std::vector<ScreenInfo> screenInfos() {
    std::vector<ScreenInfo> infos;
    for (int i = 0; i < SCREEN_COUNT; i++) infos.push_back(SCREENS[i]->info());
    return infos;
}
