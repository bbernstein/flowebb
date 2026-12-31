#include "TideStore.h"

#include <Arduino.h>
#include <LittleFS.h>

#include <algorithm>

#include "core/WeekFiles.h"

namespace {

// A week is under 4 KB. Anything bigger isn't one, and might not fit in memory.
const size_t MAX_FILE = 8192;

std::string station;
FlashState flash;
WeekFiles files;
std::vector<TideWeek> memory;  // the weeks around now, at most one of each
std::vector<WeekInfo> listed;  // what can be read from either; see listWeeks()

void dropFromMemory(int32_t week) {
    memory.erase(std::remove_if(memory.begin(), memory.end(), [week](const TideWeek& w) { return w.week == week; }),
                 memory.end());
}

void dropFromMemoryOutside(const WeekRange& held) {
    memory.erase(std::remove_if(memory.begin(), memory.end(),
                                [&held](const TideWeek& w) { return w.week < held.first || w.week > held.last; }),
                 memory.end());
}

void relist() {
    std::vector<WeekInfo> inMemory;
    for (const TideWeek& w : memory) inMemory.push_back(infoOf(w));
    listed = listWeeks(files.readable(), inMemory);
}

// Names come first, because files are deleted while going through them. They are
// read without opening the files, so one that won't open can't hide the rest.
std::vector<std::string> allPaths() {
    std::vector<std::string> paths;
    File dir = LittleFS.open("/");
    if (!dir) return paths;
    for (String p = dir.getNextFileName(); p.length() > 0; p = dir.getNextFileName()) paths.push_back(p.c_str());
    return paths;
}

// False if flash or memory failed, which says nothing about the file.
bool readFile(const std::string& path, std::string& out) {
    File f = LittleFS.open(path.c_str(), "r");
    if (!f || f.isDirectory()) return false;
    out.clear();
    if (f.size() > MAX_FILE) return true;  // empty isn't a week either
    out.resize(f.size());
    return f.read(reinterpret_cast<uint8_t*>(&out[0]), out.size()) == out.size();
}

FileCheck readWeek(const std::string& path, TideWeek& out) {
    std::string bytes;
    const bool wasRead = readFile(path, bytes);
    const FileCheck check = checkWeekFile(path, wasRead, bytes, station, out);
    files.checked(path, check, out);
    return check;
}

// A power cut leaves either the old file or the new one, never a mix.
bool writeWeek(const TideWeek& w) {
    const std::string bytes = encodeWeek(w);
    File f = LittleFS.open(NEW_WEEK_PATH, "w");
    if (!f) return false;
    const size_t written = f.write(reinterpret_cast<const uint8_t*>(bytes.data()), bytes.size());
    f.close();
    // close() writes out the last part but doesn't say if that failed, so the
    // file is read back before it replaces a good one.
    std::string check;
    if (written == bytes.size() && readFile(NEW_WEEK_PATH, check) && check == bytes &&
        LittleFS.rename(NEW_WEEK_PATH, weekPath(w.week).c_str())) {
        files.written(w);
        return true;
    }
    LittleFS.remove(NEW_WEEK_PATH);
    return false;
}

// Writes the weeks that only memory holds since a failed write. Without this,
// they would be lost once memory holds fewer weeks again.
bool writeUnsaved() {
    for (const TideWeek& w : memory) {
        if (!files.hasCopyOf(w) && !writeWeek(w)) return false;
    }
    return true;
}

void deleteFilesBefore(int32_t week) {
    for (int32_t w : files.all()) {
        if (w < week && LittleFS.remove(weekPath(w).c_str())) files.deleted(w);
    }
}

// Makes memory hold the weeks around now, reading the missing ones from flash. A
// file that can't be read is tried again each time.
void updateMemory(int64_t now) {
    const WeekRange held = weeksToHold(now, flash.works());
    dropFromMemoryOutside(held);
    for (int32_t week : files.all()) {
        if (week < held.first || week > held.last) continue;
        if (std::any_of(memory.begin(), memory.end(), [week](const TideWeek& w) { return w.week == week; })) continue;
        TideWeek w;
        if (readWeek(weekPath(week), w) == FileCheck::Good) memory.push_back(w);
    }
    relist();
}

}  // namespace

namespace TideStore {

void begin(const std::string& stationId, int64_t now) {
    station = stationId;
    files.clear();
    memory.clear();
    flash.mounted(LittleFS.begin(true));  // formats it on first use
    if (!flash.works()) Serial.println("Tide storage: flash can't be used, keeping only the nearest weeks");
    for (const std::string& path : allPaths()) {
        TideWeek w;
        if (readWeek(path, w) == FileCheck::Bad) LittleFS.remove(path.c_str());
    }
    updateMemory(now);
}

void useStation(const std::string& stationId) {
    if (stationId == station) return;
    station = stationId;
    files.clear();
    memory.clear();
    relist();
    // Any that a power cut leaves behind are deleted by begin().
    for (const std::string& path : allPaths()) LittleFS.remove(path.c_str());
}

bool save(const TideWeek& week, int64_t now) {
    bool stored = false;
    dropFromMemory(week.week);
    // Also after failed writes: the fault may have passed.
    if (flash.canTryWriting()) {
        stored = writeWeek(week);
        dropFromMemoryOutside(weeksToHold(now, false));
        if (stored) deleteFilesBefore(weeksToHold(now, true).first);
        if (flash.wrote(stored && writeUnsaved())) {
            Serial.println(flash.works() ? "Tide storage: flash works again"
                                         : "Tide storage: can't write to flash, keeping only the nearest weeks");
        }
    }
    memory.push_back(week);
    updateMemory(now);  // drops it again if it isn't near now
    return stored;
}

const std::vector<WeekInfo>& weeks() { return listed; }

int weeksAhead() { return flash.weeksAhead(); }

TideSeries around(int64_t now) {
    updateMemory(now);
    TideSeries s = seriesFromWeeks(memory, now - SHOW_BEFORE_S, now + SHOW_AFTER_S);
    s.fetchedAt = newestFetchUpTo(listed, now);
    return s;
}

}  // namespace TideStore
