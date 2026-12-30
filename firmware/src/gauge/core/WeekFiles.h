#pragma once
// The rules for the tide store's files: which to believe, delete or try again,
// and what a failed write changes. No Arduino includes, so it runs in the native
// tests.
#include <cstdint>
#include <string>
#include <vector>

#include "TideWeek.h"
#include "WeekPlan.h"

// Every week is written under this name first.
constexpr const char* NEW_WEEK_PATH = "/new.tmp";
std::string weekPath(int32_t week);
WeekInfo infoOf(const TideWeek&);

enum class FileCheck {
    Good,
    Unreadable,  // says nothing about the file: keep it and try again later
    Bad,         // damaged, another station's, or not a finished week
};

// `bytes` is what the file holds, and means nothing if `wasRead` is false. `out`
// is filled only on Good.
FileCheck checkWeekFile(const std::string& path, bool wasRead, const std::string& bytes, const std::string& stationId,
                        TideWeek& out);

// Which weeks have a file in flash.
class WeekFiles {
    std::vector<WeekInfo> good;
    std::vector<int32_t> unread;  // the last try to read these failed

public:
    void clear();
    // After trying to read a file. `week` is used only on Good.
    void checked(const std::string& path, FileCheck, const TideWeek& week);
    void written(const TideWeek&);
    void deleted(int32_t week);

    const std::vector<WeekInfo>& readable() const { return good; }
    std::vector<int32_t> all() const;      // also the unread ones
    bool hasCopyOf(const TideWeek&) const;  // false if the file is another download
};

// Whether flash can be used. Without a mount it never can. A failed write counts
// only until one works again.
class FlashState {
    bool isMounted = false;
    bool lastWriteGood = false;

public:
    void mounted(bool good) { isMounted = lastWriteGood = good; }
    bool canTryWriting() const { return isMounted; }
    bool wrote(bool good);  // true if that is a change
    bool works() const { return lastWriteGood; }
    int weeksAhead() const { return works() ? WEEKS_AHEAD : 1; }
};
