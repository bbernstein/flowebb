#include "RtcTime.h"

#include "TideSeries.h"

namespace {

constexpr int64_t DAY = 86400;
constexpr uint8_t STOPPED = 0x80;  // status bit: the oscillator lost power
// The clock is only believed after this time (November 2023).
constexpr int64_t EARLIEST = 1700000000;

uint8_t toBcd(int v) { return (uint8_t)(v / 10 * 16 + v % 10); }

// -1 unless both digits are decimal and the value is within min to max. The
// 12-hour and century bits make a value too big, so they fail here too.
int fromBcd(uint8_t b, int min, int max) {
    int tens = b >> 4, units = b & 0x0F;
    int v = tens * 10 + units;
    return (tens > 9 || units > 9 || v < min || v > max) ? -1 : v;
}

}  // namespace

bool rtcDecode(const uint8_t regs[7], uint8_t status, int64_t& utc) {
    if (status & STOPPED) return false;
    int sec = fromBcd(regs[0], 0, 59);
    int min = fromBcd(regs[1], 0, 59);
    int hour = fromBcd(regs[2], 0, 23);
    int weekday = fromBcd(regs[3], 1, 7);
    int day = fromBcd(regs[4], 1, 31);
    int month = fromBcd(regs[5], 1, 12);
    int year = fromBcd(regs[6], 0, 99);
    if (sec < 0 || min < 0 || hour < 0 || weekday < 0 || day < 0 || month < 0 || year < 0) return false;

    int64_t days = daysFromCivil(2000 + year, month, day);
    int64_t y;
    int m, d;
    civilFromDays(days, y, m, d);
    if (d != day) return false;  // such as February 30

    int64_t t = days * DAY + hour * 3600 + min * 60 + sec;
    if (t <= EARLIEST) return false;
    utc = t;
    return true;
}

void rtcEncode(int64_t utc, uint8_t regs[7]) {
    int64_t days = utc / DAY;
    int secs = (int)(utc % DAY);
    int64_t y;
    int m, d;
    civilFromDays(days, y, m, d);
    regs[0] = toBcd(secs % 60);
    regs[1] = toBcd(secs / 60 % 60);
    regs[2] = toBcd(secs / 3600);
    regs[3] = toBcd((int)((days + 4) % 7) + 1);  // Sunday is 1; 1970 began on a Thursday
    regs[4] = toBcd(d);
    regs[5] = toBcd(m);
    regs[6] = toBcd((int)(y % 100));
}
