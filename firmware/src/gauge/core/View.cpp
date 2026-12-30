#include "View.h"

namespace {
constexpr uint32_t CANT_JOIN_MS = 30000;
// After each power-up the settings QR shows this long, so the owner can
// change things even when the time server is slow.
constexpr uint32_t REMINDER_MS = 20000;
// Still no time this long after first joining: say what is missing.
constexpr uint32_t NEEDS_INTERNET_MS = 120000;
}  // namespace

View chooseView(const ViewInputs& in) {
    if (in.pairing) return View::Pairing;
    if (!in.hasStation && in.online) return View::ChooseStation;
    if (!in.online && (!in.everOnline || !in.hasStation)) {
        // Saved tides need only the time, not Wi-Fi.
        if (in.hasStation && in.clockSet && in.anyScreenReady) return View::Screens;
        return in.offlineMs < CANT_JOIN_MS ? View::Joining : View::CantJoin;
    }
    // Before GettingTime on purpose: a slow time server must not hide the QR.
    if (in.sinceFirstOnlineMs < REMINDER_MS && !in.stationSavedThisBoot)
        return View::SettingsReminder;
    if (!in.clockSet)
        return in.sinceFirstOnlineMs < NEEDS_INTERNET_MS ? View::GettingTime : View::NeedsInternet;
    if (in.anyScreenReady) return View::Screens;
    return in.tideTried ? View::NoTides : View::LoadingTides;
}

int rotate(Rotation& r, const bool* ready, int count, uint32_t nowMs, uint32_t intervalMs) {
    // current can be stale, e.g. the list of chosen screens got shorter.
    bool inRange = r.current >= 0 && r.current < count;
    if (inRange && ready[r.current] && (uint32_t)(nowMs - r.shownAt) < intervalMs)
        return r.current;

    // Search forward from the one after current; current itself is tried last,
    // so a lone ready screen stays put.
    int start = inRange ? r.current + 1 : 0;
    for (int i = 0; i < count; i++) {
        int idx = (start + i) % count;
        if (!ready[idx]) continue;
        r.current = idx;
        r.shownAt = nowMs;
        return idx;
    }
    r.current = -1;
    return -1;
}

BootDecision onPowerUp(int savedShortRuns, bool wasPowerOn) {
    BootDecision d;
    d.forgetWifi = false;
    d.shortRuns = 0;
    if (!wasPowerOn) return d;
    if (savedShortRuns >= QUICK_RESTARTS_TO_FORGET) {
        d.forgetWifi = true;
        return d;
    }
    d.shortRuns = savedShortRuns + 1;
    return d;
}
