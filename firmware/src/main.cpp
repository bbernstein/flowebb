/*
 * Created on Tue Jan 21 2025
 *
 * Copyright (c) 2025 Bernard Bernstein
 * MIT License - See LICENSE file in the project root for full license information.
 */

#include <Arduino.h>
#include "config/config.h"
#include "models/TideData.h"
#include "services/TimeService.h"
#include "services/WiFiService.h"
#include "services/TideService.h"
#include "storage/PreferencesManager.h"
#include "display/LedController.h"
#include "services/ClockSync.h"
#include "services/FetchBackoff.h"
#include "utils/JsonHelper.h"

// Global state
TideData tideData;
unsigned long lastTideCheck = 0;
ClockSyncState clockSync;
FetchBackoffState fetchBackoff;

// After recordFetchFailure: restart once enough failures pile up (logging why
// first), otherwise debug-print the count and the wait before the next try.
static void failAndMaybeRestart() {
    if (shouldRestartAfterFetchFailures(fetchBackoff)) {
        if (ENABLE_DEBUG_PRINTS) {
            Serial.printf("Fetch failed %u times in a row, restarting\n",
                          (unsigned)fetchBackoff.failures);
        }
        delay(100);  // let the serial output flush
        ESP.restart();
    }
    if (ENABLE_DEBUG_PRINTS) {
        Serial.printf("Fetch failed (%u in a row), next try in %u s\n",
                      (unsigned)fetchBackoff.failures,
                      (unsigned)(fetchRetryDelayMs(fetchBackoff.failures, FETCH_RETRY_BASE_MS,
                                                   FETCH_RETRY_MAX_MS) / 1000));
    }
}

void tryInitialDataLoad() {
    bool hasValidData = false;
    Serial.println("Starting initial data load...");
    
    // Add a small delay to make sure everything is ready
    delay(100);
    
    // Try to load saved tide data first
    Serial.println("Attempting to load saved data...");
    if (PreferencesManager::loadTideData(tideData)) {
        Serial.println("Successfully loaded saved data, checking validity...");
        time_t now = TimeService::getCurrentTime();
        
        // Check if saved data is still valid
        if (!tideData.needsUpdate(now)) {
            Serial.println("Using saved tide data");
            hasValidData = true;
        } else {
            Serial.println("Saved data is too old or expired, fetching new data");
        }
    } else {
        Serial.println("No valid saved data found");
    }
    
    // Fetch new data if needed
    if (!hasValidData) {
        Serial.println("Attempting to fetch new tide data...");
        if (TideService::fetchTideData(tideData)) {
            Serial.println("Initial tide data fetched successfully");
            delay(100); // Small delay before saving
            if (PreferencesManager::saveTideData(tideData)) {
                Serial.println("New data saved successfully");
            } else {
                Serial.println("Failed to save new data");
            }
            recordFetchSuccess(fetchBackoff);
        } else {
            Serial.println("Failed to fetch initial tide data");
            // Count it so loop() waits out the backoff instead of retrying now.
            recordFetchFailure(fetchBackoff, millis());
        }
    }
}

bool inProgrammingMode() {
    pinMode(PROG_PIN, INPUT_PULLUP);
    delay(PROG_MODE_CHECK_DELAY);  // Give pin time to stabilize
    if (ENABLE_DEBUG_PRINTS) {
        Serial.print("PROG_PIN state: ");
        Serial.println(digitalRead(PROG_PIN));
    }
    return digitalRead(PROG_PIN) == LOW;
}

void setup() {
    if (ENABLE_DEBUG_PRINTS) {
        pinMode(PROG_PIN, OUTPUT);
        digitalWrite(PROG_PIN, LOW);

        Serial.begin(115200);
        delay(1000);  // Give USB CDC time to initialize
        // Bounded (#27): with USB CDC, !Serial stays true until a host opens
        // the port, so an unbounded wait hangs a battery boot forever.
        unsigned long serialWaitStart = millis();
        while (!Serial && millis() - serialWaitStart < SERIAL_WAIT_MS) {
            delay(10);
        }
        Serial.println("ESP32-S3 Tide Tracker Starting...");
    }
    
    // Check if we're in programming mode
    if (inProgrammingMode()) {
        if (ENABLE_DEBUG_PRINTS) {
            Serial.println("Programming mode detected, disabling deep sleep");
        }
        return;
    }
    
    // Initialize components
    PreferencesManager::initialize();
    LedController::initialize();
    
    // Check if this is a wake from deep sleep
    esp_sleep_wakeup_cause_t wakeup_reason = esp_sleep_get_wakeup_cause();
    bool needsDataUpdate = true;
    
    if (wakeup_reason == ESP_SLEEP_WAKEUP_TIMER) {
        // Try to use saved data first
        if (PreferencesManager::loadTideData(tideData)) {
            time_t now = TimeService::getCurrentTime();
            if (!tideData.needsUpdate(now)) {
                needsDataUpdate = false;
            }
        }
    }
    
    // Only connect to WiFi if we need to update data
    if (needsDataUpdate) {
        if (WiFiService::connect()) {
            TimeService::initialize();
            recordClockSyncAttempt(clockSync, millis());
            TimeService::waitForSync();
            tryInitialDataLoad();
            WiFiService::disconnect();
        } else {
            // If WiFi fails, try to use saved data anyway
            PreferencesManager::loadTideData(tideData);
        }
    }
}

void loop() {
    try {
        time_t now = TimeService::getCurrentTime();
        
        // Update LED display
        LedController::updateDisplay(tideData);
        
        // If Wi-Fi was down at boot, NTP never ran and the clock reads ~1970.
        // Retry the sync (with backoff) so the device can recover. needsUpdate
        // is meaningless until the clock is set, so it is checked only then.
        bool clockSet = isClockSet(now);
        bool syncClock = shouldAttemptClockSync(clockSync, now, millis(), CLOCK_SYNC_RETRY_MS);
        bool fetchData = clockSet && tideData.needsUpdate(now) &&
                         shouldAttemptFetch(fetchBackoff, millis());

        if (syncClock || fetchData) {
            if (ENABLE_DEBUG_PRINTS) {
                Serial.println(syncClock ? "Clock not set, connecting to WiFi for NTP..."
                                         : "Tide data needs update, connecting to WiFi...");
            }
            if (syncClock) {
                recordClockSyncAttempt(clockSync, millis());
            }

            // A connect failure counts against the fetch backoff only if this
            // pass wanted a fetch (not when it only wanted a clock sync).
            bool wantedFetch = fetchData;
            bool connected = WiFiService::connect();
            if (!connected && wantedFetch) {
                recordFetchFailure(fetchBackoff, millis());
                failAndMaybeRestart();
            }
            if (connected) {
                if (syncClock) {
                    TimeService::initialize();
                    TimeService::waitForSync();
                    now = TimeService::getCurrentTime();
                    fetchData = isClockSet(now) && tideData.needsUpdate(now) &&
                                shouldAttemptFetch(fetchBackoff, millis());
                }
                if (fetchData) {
                    if (TideService::fetchTideData(tideData)) {
                        if (ENABLE_DEBUG_PRINTS) {
                            Serial.println("Tide data updated successfully");
                        }
                        PreferencesManager::saveTideData(tideData);
                        recordFetchSuccess(fetchBackoff);
                    } else {
                        if (ENABLE_DEBUG_PRINTS) {
                            Serial.println("Failed to update tide data");
                        }
                        recordFetchFailure(fetchBackoff, millis());
                        failAndMaybeRestart();
                    }
                }
                WiFiService::disconnect();
            }
            if (syncClock) {
                // Measure the backoff from the end of the attempt: connect can
                // block for WIFI_TIMEOUT, and the radio should then rest.
                recordClockSyncAttempt(clockSync, millis());
            }
        }
        
        // Only use a small delay in the loop to allow LED updates
        delay(10); // Small delay to prevent tight loop
        
    } catch (...) {
        if (ENABLE_DEBUG_PRINTS) {
            Serial.println("Caught exception in main loop");
        }
    }
}
