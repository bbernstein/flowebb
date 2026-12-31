#include "RtcClock.h"

#include <Arduino.h>
#include <Wire.h>
#include <esp_sntp.h>
#include <sys/time.h>
#include <time.h>

#include <atomic>

#include "core/RtcTime.h"

namespace {

// The board's motion sensor shares this bus and is left alone.
const int SDA_PIN = 6;
const int SCL_PIN = 7;
const uint8_t ADDRESS = 0x68;
const uint8_t REG_TIME = 0x00;
const uint8_t REG_STATUS = 0x0F;
// A module that stops answering must not hold up the screen.
const uint16_t TIMEOUT_MS = 10;
// One failed read must not turn the module off until the next power-up. Without a
// module this makes the start 0.2 s longer.
const int FIND_TRIES = 5;
const uint32_t FIND_PAUSE_MS = 50;

bool found = false;
std::atomic<bool> synced(false);

// Runs in the network task, so it only leaves a note for loop().
void onTimeSync(struct timeval*) { synced = true; }

bool readRegs(uint8_t first, uint8_t* out, size_t count) {
    Wire.beginTransmission(ADDRESS);
    Wire.write(first);
    if (Wire.endTransmission() != 0) return false;
    if (Wire.requestFrom(ADDRESS, count, true) != count) return false;
    for (size_t i = 0; i < count; i++) out[i] = (uint8_t)Wire.read();
    return true;
}

bool writeRegs(uint8_t first, const uint8_t* data, size_t count) {
    Wire.beginTransmission(ADDRESS);
    Wire.write(first);
    Wire.write(data, count);
    return Wire.endTransmission() == 0;
}

}  // namespace

namespace RtcClock {

void begin() {
    uint8_t regs[7], status;
    const bool busWorks = Wire.begin(SDA_PIN, SCL_PIN);
    Wire.setTimeOut(TIMEOUT_MS);
    for (int i = 0; busWorks && !found && i < FIND_TRIES; i++) {
        if (i > 0) delay(FIND_PAUSE_MS);
        found = readRegs(REG_TIME, regs, sizeof regs) && readRegs(REG_STATUS, &status, 1);
    }
    if (!found) {
        Serial.println("Clock module: not found");
        return;
    }
    // Kept by the SDK when configTime() restarts the time client.
    sntp_set_time_sync_notification_cb(onTimeSync);

    int64_t utc;
    if (!rtcDecode(regs, status, utc)) {
        Serial.println("Clock module: found, time not set");
        return;
    }
    struct timeval tv = {(time_t)utc, 0};
    settimeofday(&tv, nullptr);
    Serial.println("Clock module: found");
}

void loop() {
    // Cleared first, so a failed write waits for the next sync.
    if (!found || !synced.exchange(false)) return;
    uint8_t regs[7], status;
    rtcEncode(time(nullptr), regs);
    if (!writeRegs(REG_TIME, regs, sizeof regs) || !readRegs(REG_STATUS, &status, 1)) return;
    status &= 0x7F;  // the time is good again
    writeRegs(REG_STATUS, &status, 1);
}

}  // namespace RtcClock
