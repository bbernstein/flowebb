#include "RetryTiming.h"

namespace {

constexpr uint32_t FIRST_WAIT_MS = 60000;
constexpr uint32_t LONGEST_WAIT_MS = 3600000;
constexpr uint32_t CAPPED_FROM = 7;  // 60 s * 2^6 is over an hour
constexpr uint32_t LONG_OFFLINE_MS = 600000;
constexpr uint32_t DAY_MS = 86400000;

}  // namespace

uint32_t fetchWaitMs(uint32_t failures, uint32_t random) {
    if (failures == 0) return 0;
    const uint32_t full = failures >= CAPPED_FROM ? LONGEST_WAIT_MS : FIRST_WAIT_MS << (failures - 1);
    // Random, so that gauges that failed together don't retry together.
    return full / 2 + random % (full / 2 + 1);
}

uint32_t wifiRetryMs(uint32_t offlineMs) { return offlineMs < LONG_OFFLINE_MS ? 30000 : 300000; }

bool radioRestartDue(uint32_t sinceContactMs, uint32_t sinceRestartMs) {
    return sinceContactMs >= DAY_MS && sinceRestartMs >= DAY_MS;
}

bool pairingOver(bool hasOldWifi, uint32_t sinceLastAttemptMs) {
    return hasOldWifi && sinceLastAttemptMs >= PAIRING_LIMIT_MS;
}
