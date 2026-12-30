#pragma once
// How long to wait before trying again. Retries never stop. No Arduino includes,
// so it runs in the native tests.
#include <cstdint>

// The wait after `failures` failed downloads in a row. `random` is any 32-bit
// value. Result is 50% to 100% of min(60 s * 2^(failures-1), 1 h); 0 for 0
// failures.
uint32_t fetchWaitMs(uint32_t failures, uint32_t random);
// Between attempts to rejoin Wi-Fi: 30 s, then 5 min after 10 min offline.
uint32_t wifiRetryMs(uint32_t offlineMs);
// True after a day with no contact, and at most once a day.
bool radioRestartDue(uint32_t sinceContactMs, uint32_t sinceRestartMs);
