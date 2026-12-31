#include "CheckPace.h"

#include "../../services/FetchBackoff.h"

bool CheckPace::due(uint32_t nowMs, bool choosing) {
    sinceEnd.update(nowMs);
    if (choosing && !wasChoosing) sinceChoosing.restart(nowMs);
    sinceChoosing.update(nowMs);
    wasChoosing = choosing;
    quick = choosing && sinceChoosing.ms() < CHOOSING_FOR_MS;

    if (!checked) return true;
    if (failures > 0) return sinceEnd.ms() >= fetchRetryDelayMs(failures, FETCH_RETRY_BASE_MS, FETCH_RETRY_MAX_MS);
    return sinceEnd.ms() >= (quick ? CHOOSING_EVERY_MS : waitMs);
}

void CheckPace::ended(bool answered, uint32_t nowMs, uint32_t random) {
    sinceEnd.restart(nowMs);
    checked = true;
    if (!answered) {
        if (failures < UINT8_MAX) failures++;
        return;
    }
    failures = 0;
    // Also after the 5 s checks: gauges powered up together would otherwise
    // leave them together.
    waitMs = quick || !answeredYet ? random % (CHECK_EVERY_MS + 1) : CHECK_EVERY_MS;
    answeredYet = true;
}
