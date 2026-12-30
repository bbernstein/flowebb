#include "TideStore.h"

#include <Arduino.h>
#include <LittleFS.h>

#include <algorithm>

namespace {

const char* NEW_FILE = "/new.tmp";
// A week is under 4 KB. Anything bigger isn't one, and might not fit in memory.
const size_t MAX_FILE = 8192;

std::string station;
bool flashWorks = false;
std::vector<WeekInfo> files;   // weeks readable from flash
std::vector<TideWeek> memory;  // the weeks around now, at most one of each
std::vector<WeekInfo> listed;  // both together; see listWeeks()

std::string pathOf(int32_t week) { return "/w" + std::to_string(week) + ".bin"; }

WeekInfo infoOf(const TideWeek& w) { return {w.week, w.fetchedAt, w.complete()}; }

template <typename T>
void dropWeek(std::vector<T>& from, int32_t week) {
    from.erase(std::remove_if(from.begin(), from.end(), [week](const T& w) { return w.week == week; }), from.end());
}

void relist() {
    std::vector<WeekInfo> inMemory;
    for (const TideWeek& w : memory) inMemory.push_back(infoOf(w));
    listed = listWeeks(files, inMemory);
}

void flashFailed() {
    flashWorks = false;
    Serial.println("Tide storage: flash can't be used, keeping only the nearest weeks");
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

bool readFile(const std::string& path, std::string& out) {
    File f = LittleFS.open(path.c_str(), "r");
    if (!f || f.isDirectory() || f.size() > MAX_FILE) return false;
    out.resize(f.size());
    return f.read(reinterpret_cast<uint8_t*>(&out[0]), out.size()) == out.size();
}

// True only for an undamaged week of this station under its own name.
bool readWeek(const std::string& path, TideWeek& out) {
    std::string bytes;
    return readFile(path, bytes) && decodeWeek(reinterpret_cast<const uint8_t*>(bytes.data()), bytes.size(), out) &&
           out.stationId == station && pathOf(out.week) == path;
}

// A power cut leaves either the old file or the new one, never a mix.
bool writeWeek(const TideWeek& w) {
    const std::string bytes = encodeWeek(w);
    File f = LittleFS.open(NEW_FILE, "w");
    if (!f) return false;
    const size_t written = f.write(reinterpret_cast<const uint8_t*>(bytes.data()), bytes.size());
    f.close();
    // close() writes out the last part but doesn't say if that failed, so the
    // file is read back before it replaces a good one.
    std::string check;
    if (written == bytes.size() && readFile(NEW_FILE, check) && check == bytes &&
        LittleFS.rename(NEW_FILE, pathOf(w.week).c_str())) {
        return true;
    }
    LittleFS.remove(NEW_FILE);
    return false;
}

void deleteFilesBefore(int32_t week) {
    const std::vector<WeekInfo> all = files;
    for (const WeekInfo& w : all) {
        if (w.week < week && LittleFS.remove(pathOf(w.week).c_str())) dropWeek(files, w.week);
    }
}

// Makes memory hold the weeks around now, reading the missing ones from flash.
void updateMemory(int64_t now) {
    const WeekRange held = weeksToHold(now, flashWorks);
    memory.erase(std::remove_if(memory.begin(), memory.end(),
                                [&held](const TideWeek& w) { return w.week < held.first || w.week > held.last; }),
                 memory.end());
    const std::vector<WeekInfo> all = files;
    for (const WeekInfo& f : all) {
        if (f.week < held.first || f.week > held.last) continue;
        if (std::any_of(memory.begin(), memory.end(), [&f](const TideWeek& w) { return w.week == f.week; })) continue;
        TideWeek w;
        if (readWeek(pathOf(f.week), w)) {
            memory.push_back(w);
        } else {
            dropWeek(files, f.week);  // so that it is downloaded again
        }
    }
    relist();
}

}  // namespace

namespace TideStore {

void begin(const std::string& stationId, int64_t now) {
    station = stationId;
    files.clear();
    memory.clear();
    flashWorks = LittleFS.begin(true);  // formats it on first use
    if (!flashWorks) flashFailed();
    for (const std::string& path : allPaths()) {
        TideWeek w;
        if (readWeek(path, w)) {
            files.push_back(infoOf(w));
        } else {
            LittleFS.remove(path.c_str());  // also a leftover NEW_FILE
        }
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
    if (flashWorks) {
        if (writeWeek(week)) {
            dropWeek(files, week.week);
            files.push_back(infoOf(week));
            deleteFilesBefore(weeksToHold(now, true).first);
        } else {
            flashFailed();
        }
    }
    dropWeek(memory, week.week);
    memory.push_back(week);
    updateMemory(now);  // drops it again if it isn't near now
    return flashWorks;
}

const std::vector<WeekInfo>& weeks() { return listed; }

int weeksAhead() { return flashWorks ? WEEKS_AHEAD : 1; }

TideSeries around(int64_t now) {
    updateMemory(now);
    TideSeries s = seriesFromWeeks(memory, now - SHOW_BEFORE_S, now + SHOW_AFTER_S);
    s.fetchedAt = newestFetch(listed);
    return s;
}

}  // namespace TideStore
