#pragma once
// An optional DS3231 battery-backed clock module, so the gauge knows the time
// after a power cut with no internet. Most gauges have none. Device only.
namespace RtcClock {
void begin();  // sets the system clock if the module has a good time
void loop();   // after each internet time sync, writes it to the module
}  // namespace RtcClock
