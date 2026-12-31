#include "WeekFiles.h"

#include <algorithm>
#include <cstdlib>
#include <utility>

namespace {

// False if weekPath() doesn't make that name.
bool weekFromPath(const std::string& path, int32_t& week) {
    if (path.compare(0, 2, "/w") != 0) return false;
    const int32_t w = (int32_t)std::strtol(path.c_str() + 2, nullptr, 10);
    if (weekPath(w) != path) return false;
    week = w;
    return true;
}

}  // namespace

std::string weekPath(int32_t week) { return "/w" + std::to_string(week) + ".bin"; }

WeekInfo infoOf(const TideWeek& w) { return {w.week, w.fetchedAt, w.complete()}; }

FileCheck checkWeekFile(const std::string& path, bool wasRead, const std::string& bytes, const std::string& stationId,
                        TideWeek& out) {
    if (path == NEW_WEEK_PATH) return FileCheck::Bad;
    if (!wasRead) return FileCheck::Unreadable;
    TideWeek w;
    if (!decodeWeek(reinterpret_cast<const uint8_t*>(bytes.data()), bytes.size(), w) || w.stationId != stationId ||
        weekPath(w.week) != path) {
        return FileCheck::Bad;
    }
    out = std::move(w);
    return FileCheck::Good;
}

void WeekFiles::clear() {
    good.clear();
    unread.clear();
}

void WeekFiles::checked(const std::string& path, FileCheck check, const TideWeek& w) {
    if (check == FileCheck::Good) {
        written(w);
        return;
    }
    int32_t week;
    if (!weekFromPath(path, week)) return;
    deleted(week);
    if (check == FileCheck::Unreadable) unread.push_back(week);
}

void WeekFiles::written(const TideWeek& w) {
    deleted(w.week);
    good.push_back(infoOf(w));
}

void WeekFiles::deleted(int32_t week) {
    good.erase(std::remove_if(good.begin(), good.end(), [week](const WeekInfo& w) { return w.week == week; }),
               good.end());
    unread.erase(std::remove(unread.begin(), unread.end(), week), unread.end());
}

std::vector<int32_t> WeekFiles::all() const {
    std::vector<int32_t> weeks = unread;
    for (const WeekInfo& w : good) weeks.push_back(w.week);
    return weeks;
}

bool WeekFiles::hasCopyOf(const TideWeek& w) const {
    const WeekInfo* file = findWeek(good, w.week);
    return file && file->fetchedAt == w.fetchedAt;
}

bool FlashState::wrote(bool good) {
    const bool changed = good != lastWriteGood;
    lastWriteGood = good;
    return changed;
}
