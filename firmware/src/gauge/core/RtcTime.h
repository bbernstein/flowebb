#pragma once
// The time registers of a DS3231 clock module: 0x00 to 0x06, holding UTC in
// 24-hour mode, years 2000 to 2099. No Arduino includes, so it runs in the
// native tests.
#include <cstdint>

// `status` is register 0x0F. False, leaving `utc` alone, if the module lost
// power or the registers don't hold a believable time.
bool rtcDecode(const uint8_t regs[7], uint8_t status, int64_t& utc);
void rtcEncode(int64_t utc, uint8_t regs[7]);
