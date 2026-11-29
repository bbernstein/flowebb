/*
 * Created on Tue Jan 21 2025
 *
 * Copyright (c) 2025 Bernard Bernstein
 */

#include "JsonHelper.h"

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

    // Load basic data
    tideData.type = (const char*)tideJson["type"];
    tideData.currentHeight = (double)tideJson["currentHeight"];
    tideData.lastUpdateTime = (unsigned long)((double)tideJson["lastUpdateTime"]);

    // Load current extreme
    deserializeExtreme(tideJson["current"], tideData.current);

    // Load future extremes
    tideData.numExtremes = (int)saved;
    for(int i = 0; i < tideData.numExtremes; i++) {
        deserializeExtreme(extremesArray[i], tideData.extremes[i]);
    }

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
void JsonHelper::deserializeExtreme(JSONVar jsonExtreme, TideExtreme& extreme) {
    extreme.timestamp = (time_t)((double)jsonExtreme["timestamp"]);
    adjustTimestampForTimezone(extreme.timestamp, false);
    extreme.height = (double)jsonExtreme["height"];
    extreme.isHigh = (bool)jsonExtreme["isHigh"];
}

void JsonHelper::adjustTimestampForTimezone(time_t& timestamp, bool toUTC) {
    if (toUTC) {
        timestamp += GMT_OFFSET_SEC + DAYLIGHT_OFFSET_SEC;
    } else {
        timestamp -= GMT_OFFSET_SEC + DAYLIGHT_OFFSET_SEC;
    }
}
