#pragma once
// What the gauge shows: which full-screen state applies, which tide screen is
// up, and when a run of quick power cycles means "set up Wi-Fi again". Pure
// logic, no Arduino includes, so it runs in the native tests.
#include <cstdint>

enum class View {
    Pairing,
    Joining,
    CantJoin,
    ChooseStation,
    GettingTime,
    NeedsInternet,
    SettingsReminder,
    Screens,
    LoadingTides,
    NoTides
};

struct ViewInputs {
    bool pairing, online, everOnline, clockSet, hasStation, stationSavedThisBoot;
    bool anyScreenReady, tideTried;  // tideTried: a fetch for this station has finished
    uint32_t offlineMs;              // since boot or since the link dropped
    uint32_t sinceFirstOnlineMs;     // 0 while never online
};

View chooseView(const ViewInputs&);

struct Rotation {
    int current = -1;
    uint32_t shownAt = 0;
};

// Index to show, or -1 if none is ready. Moves on after intervalMs, skips ones
// that aren't ready, and leaves at once if the current one stops being ready.
int rotate(Rotation&, const bool* ready, int count, uint32_t nowMs, uint32_t intervalMs);

constexpr int QUICK_RESTARTS_TO_FORGET = 3;
constexpr uint32_t QUICK_RESTART_MS = 10000;
struct BootDecision {
    bool forgetWifi;  // open pairing; the old network is kept in case nobody pairs
    int shortRuns;  // value to save now
};
BootDecision onPowerUp(int savedShortRuns, bool wasPowerOn);
