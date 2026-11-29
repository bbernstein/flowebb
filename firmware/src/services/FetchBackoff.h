#pragma once
// Hardware-independent fetch-retry backoff for loop() (issue #20). No
// Arduino.h, so host unit tests in test/native/ can include it.
#include <cstdint>

// First retry waits FETCH_RETRY_BASE_MS after a failure; each further
// consecutive failure doubles the wait, up to FETCH_RETRY_MAX_MS. Each attempt
// can block for up to WIFI_TIMEOUT, so the radio needs the rest.
const uint32_t FETCH_RETRY_BASE_MS = 60000;    // 1 min
const uint32_t FETCH_RETRY_MAX_MS = 900000;    // 15 min
// After this many consecutive failures (about an hour) loop() reboots, as a
// self-heal for a wedged Wi-Fi stack.
const uint8_t FETCH_FAILURES_BEFORE_RESTART = 8;

struct FetchBackoffState {
    uint8_t failures = 0;        // consecutive failed attempts (saturates)
    uint32_t lastFailureMs = 0;  // millis() at the end of the last failure
};

// Wait required after `failures` consecutive failures: 0 for none, else
// base * 2^(failures-1), capped at maxMs. Never overflows.
inline uint32_t fetchRetryDelayMs(uint8_t failures, uint32_t baseMs, uint32_t maxMs) {
    if (failures == 0) return 0;
    uint32_t delay = baseMs;
    for (uint8_t i = 1; i < failures && delay < maxMs; i++) {
        delay = delay > maxMs / 2 ? maxMs : delay * 2;
    }
    return delay < maxMs ? delay : maxMs;
}

// True when no failure is pending, or the backoff since the last failure has
// elapsed. Unsigned subtraction handles millis() wraparound.
inline bool shouldAttemptFetch(const FetchBackoffState& s, uint32_t nowMs) {
    if (s.failures == 0) return true;
    uint32_t wait = fetchRetryDelayMs(s.failures, FETCH_RETRY_BASE_MS, FETCH_RETRY_MAX_MS);
    return (uint32_t)(nowMs - s.lastFailureMs) >= wait;
}

inline void recordFetchFailure(FetchBackoffState& s, uint32_t nowMs) {
    if (s.failures < UINT8_MAX) s.failures++;
    s.lastFailureMs = nowMs;
}

inline void recordFetchSuccess(FetchBackoffState& s) {
    s.failures = 0;
    s.lastFailureMs = 0;
}

inline bool shouldRestartAfterFetchFailures(const FetchBackoffState& s) {
    return s.failures >= FETCH_FAILURES_BEFORE_RESTART;
}
