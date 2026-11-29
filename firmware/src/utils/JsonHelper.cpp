/*
 * Created on Tue Jan 21 2025
 *
 * Copyright (c) 2025 Bernard Bernstein
 */

#include "JsonHelper.h"

#include <cmath>

String JsonHelper::serializeTideData(const TideData& tideData) {
    JSONVar tideJson;
    
    tideJson["type"] = tideData.type;
    tideJson["currentHeight"] = tideData.currentHeight;
    tideJson["lastUpdateTime"] = (double)tideData.lastUpdateTime;
    
    // Arduino_JSON quirk (#26): assigning a temporary JSONVar picks the move
    // overload, which never links the value into the parent, so the saved
    // JSON held nulls. Assign named JSONVars so the copy overload runs.
    JSONVar current = serializeExtreme(tideData.current);
    tideJson["current"] = current;

    JSONVar extremesArray = JSON.parse("[]");
    for (int i = 0; i < tideData.numExtremes; i++) {
        JSONVar extreme = serializeExtreme(tideData.extremes[i]);
        extremesArray[i] = extreme;
    }
    tideJson["extremes"] = extremesArray;
    tideJson["numExtremes"] = tideData.numExtremes;
    
    return JSON.stringify(tideJson);
}

bool JsonHelper::deserializeTideData(const String& jsonString, TideData& tideData) {
    if (jsonString.length() == 0) {
        return false;
    }
    
    JSONVar tideJson = JSON.parse(jsonString);
    if (JSON.typeof(tideJson) == "undefined") {
        return false;
    }
    
    // Validate the extremes count before touching tideData: a corrupt or
    // foreign save must not overrun extremes[] (issue #19).
    JSONVar extremesArray = tideJson["extremes"];
    int arrayLen = JSON.typeof(extremesArray) == "array" ? extremesArray.length() : 0;
    JSONVar savedCount = tideJson["numExtremes"];
    double saved = JSON.typeof(savedCount) == "number" ? (double)savedCount : -1.0;
    if (!isValidSavedExtremeCount(saved, arrayLen, MAX_EXTREMES)) {
        tideData.numExtremes = 0;
        return false;
    }

    // Validate every field into locals before writing tideData, so a bad
    // cache (for example nulls saved by pre-#26 firmware) is rejected whole.
    JSONVar lastUpdate = tideJson["lastUpdateTime"];
    JSONVar height = tideJson["currentHeight"];
    JSONVar type = tideJson["type"];
    if (JSON.typeof(lastUpdate) != "number" || JSON.typeof(height) != "number" ||
        JSON.typeof(type) != "string") {
        tideData.numExtremes = 0;
        return false;
    }
    double lastUpdateSec = (double)lastUpdate;
    double heightValue = (double)height;
    if (!isValidSavedEpoch(lastUpdateSec) || lastUpdateSec < 0 || !std::isfinite(heightValue)) {
        tideData.numExtremes = 0;
        return false;
    }

    TideExtreme current;
    if (!deserializeExtreme(tideJson["current"], current)) {
        tideData.numExtremes = 0;
        return false;
    }
    TideExtreme parsed[MAX_EXTREMES];
    int count = (int)saved;
    for (int i = 0; i < count; i++) {
        if (!deserializeExtreme(extremesArray[i], parsed[i])) {
            tideData.numExtremes = 0;
            return false;
        }
    }

    tideData.type = (const char*)type;
    tideData.currentHeight = heightValue;
    tideData.lastUpdateTime = (unsigned long)lastUpdateSec;
    tideData.current = current;
    for (int i = 0; i < count; i++) tideData.extremes[i] = parsed[i];
    tideData.numExtremes = count;
    return true;
}

JSONVar JsonHelper::serializeExtreme(const TideExtreme& extreme) {
    JSONVar jsonExtreme;
    time_t timestamp = extreme.timestamp;
    adjustTimestampForTimezone(timestamp, true);
    
    jsonExtreme["timestamp"] = (double)timestamp;
    jsonExtreme["height"] = extreme.height;
    jsonExtreme["isHigh"] = extreme.isHigh;
    
    return jsonExtreme;
}

// By value, not const&: JSONVar::operator[] has no const overload, so on a
// const JSONVar `j["timestamp"]` silently compiles as the built-in subscript
// "timestamp"[(int)j] and yields 't' (#26).
bool JsonHelper::deserializeExtreme(JSONVar jsonExtreme, TideExtreme& extreme) {
    if (JSON.typeof(jsonExtreme) != "object") return false;
    JSONVar timestamp = jsonExtreme["timestamp"];
    JSONVar height = jsonExtreme["height"];
    JSONVar isHigh = jsonExtreme["isHigh"];
    if (JSON.typeof(timestamp) != "number" || JSON.typeof(height) != "number" ||
        JSON.typeof(isHigh) != "boolean") {
        return false;
    }
    double timestampSec = (double)timestamp;
    double heightValue = (double)height;
    if (!isValidSavedEpoch(timestampSec) || !std::isfinite(heightValue)) return false;

    extreme.timestamp = (time_t)timestampSec;
    adjustTimestampForTimezone(extreme.timestamp, false);
    extreme.height = heightValue;
    extreme.isHigh = (bool)isHigh;
    return true;
}

void JsonHelper::adjustTimestampForTimezone(time_t& timestamp, bool toUTC) {
    if (toUTC) {
        timestamp += GMT_OFFSET_SEC + DAYLIGHT_OFFSET_SEC;
    } else {
        timestamp -= GMT_OFFSET_SEC + DAYLIGHT_OFFSET_SEC;
    }
}
