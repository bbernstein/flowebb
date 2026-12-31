#include "CheckPace.h"

#include "../../services/FetchBackoff.h"

bool CheckPace::due(uint32_t nowMs, bool choosing) {
    sinceEnd.update(nowMs);
    if (choosing && !wasChoosing) sinceChoosing.restart(nowMs);
    sinceChoosing.update(nowMs);
    wasChoosing = choosing;
    quick = choosing && sinceChoosing.ms() < CHOOSING_FOR_MS;

    if (waitingTurn) {
        sinceGaveWay.update(nowMs);
        if (sinceGaveWay.ms() < GAVE_WAY_MS) return false;
        waitingTurn = false;
    }
    if (!checked) return true;
    if (failures > 0) return sinceEnd.ms() >= fetchRetryDelayMs(failures, FETCH_RETRY_BASE_MS, FETCH_RETRY_MAX_MS);
    return sinceEnd.ms() >= (quick ? CHOOSING_EVERY_MS : waitMs);
}

void CheckPace::ended(bool answered, uint32_t nowMs, uint32_t random) {
    sinceEnd.restart(nowMs);
    checked = true;
    // Gauges powered up together would otherwise leave the 5 s checks together.
    // Kept through failures, because the 5 s checks can be over when one works.
    if (quick) randomWait = true;
    if (!answered) {
        if (failures < UINT8_MAX) failures++;
        return;
    }
    failures = 0;
    waitMs = randomWait ? random % (CHECK_EVERY_MS + 1) : CHECK_EVERY_MS;
    randomWait = false;
}

void CheckPace::gaveWay(uint32_t nowMs) {
    if (!waitingTurn) sinceFirstGaveWay.restart(nowMs);
    sinceFirstGaveWay.update(nowMs);
    if (sinceFirstGaveWay.ms() > GAVE_WAY_MAX_MS - GAVE_WAY_MS) return;
    sinceGaveWay.restart(nowMs);
    waitingTurn = true;
}
