#include "WifiSetup.h"

#include <Arduino.h>
#include <ESPmDNS.h>
#include <WiFi.h>
#include <WiFiProv.h>
#include <esp_wifi.h>

#include "core/ElapsedMs.h"
#include "core/RetryTiming.h"

// Arduino's event task also reads every finished Wi-Fi scan, and reading empties
// the list. It often beat Bluetooth setup to it, so the phone app was told there
// were no networks. The linker (--wrap in platformio.ini) sends that call here
// instead. WiFi.scanNetworks() therefore does not work in this program.
extern "C" void __wrap__ZN13WiFiScanClass9_scanDoneEv() {}

// The setup manager's own scan calls, the same ones the phone app triggers.
extern "C" esp_err_t wifi_prov_mgr_wifi_scan_start(bool blocking, bool passive, uint8_t group_channels, uint32_t period_ms);
extern "C" bool wifi_prov_mgr_wifi_scan_finished(void);
extern "C" uint16_t wifi_prov_mgr_wifi_scan_result_count(void);

namespace {

char provName[16];
char pinText[9];
char host[20];

// Written by the Wi-Fi event task, read by loop().
volatile bool provisioning = false;
volatile WifiSetup::PairState provState = WifiSetup::PairState::Waiting;
// WiFi.status() is not used for this: after some drops (reason AUTH_EXPIRE) it
// keeps saying "connected" until the address expires, about 2 minutes later.
volatile bool linkUp = false;

// Written by loop() only.
bool isPairing = false, isOnline = false, joinedOnce = false, mdnsUp = false;
uint32_t lastRetry = 0;
ElapsedMs offline, sinceFirstOnline;

void onWiFiEvent(arduino_event_t* event) {
    switch (event->event_id) {
        case ARDUINO_EVENT_PROV_START:
            provisioning = true;
            Serial.println("Bluetooth setup started");
            break;
        case ARDUINO_EVENT_PROV_CRED_RECV:
            provState = WifiSetup::PairState::Joining;
            Serial.println("Wi-Fi details received");
            break;
        case ARDUINO_EVENT_PROV_CRED_FAIL:
            provState = WifiSetup::PairState::Refused;
            wifi_prov_mgr_reset_sm_state_on_failure();  // let the app try again
            Serial.println("Wi-Fi details rejected");
            break;
        case ARDUINO_EVENT_PROV_END:
            provisioning = false;
            Serial.println("Bluetooth setup finished");
            break;
        case ARDUINO_EVENT_WIFI_STA_GOT_IP:
            linkUp = true;
            Serial.println("Wi-Fi connected");
            break;
        case ARDUINO_EVENT_WIFI_STA_DISCONNECTED:
        case ARDUINO_EVENT_WIFI_STA_LOST_IP:
        case ARDUINO_EVENT_WIFI_STA_STOP:  // the radio was turned off
            linkUp = false;
            break;
        default:
            break;
    }
}

bool startMdns() {
    if (!MDNS.begin(host)) return false;
    MDNS.addService("http", "tcp", 80);
    return true;
}

}  // namespace

namespace WifiSetup {

void begin() {
    uint8_t mac[6];
    esp_read_mac(mac, ESP_MAC_WIFI_STA);
    snprintf(provName, sizeof(provName), "PROV_%02X%02X%02X", mac[3], mac[4], mac[5]);
    snprintf(host, sizeof(host), "flowebb-%02x%02x%02x", mac[3], mac[4], mac[5]);

    offline.restart(millis());
    lastRetry = millis();
    WiFi.onEvent(onWiFiEvent);
    WiFi.mode(WIFI_STA);  // radio on first, so the PIN comes from real entropy
    snprintf(pinText, sizeof(pinText), "%08u", (unsigned)(esp_random() % 100000000u));
    WiFiProv.beginProvision(WIFI_PROV_SCHEME_BLE, WIFI_PROV_SCHEME_HANDLER_FREE_BTDM,
                            WIFI_PROV_SECURITY_1, pinText, provName);
}

void loop() {
    const uint32_t ms = millis();
    isPairing = provisioning;
    // Wi-Fi is up a few seconds before the phone app finishes. Waiting for that
    // gives the settings QR code its full time on screen.
    isOnline = !isPairing && linkUp;

    if (isOnline && !joinedOnce) {
        joinedOnce = true;
        sinceFirstOnline.restart(ms);
    }
    if (joinedOnce) sinceFirstOnline.update(ms);
    // Once started, mDNS follows later drops and rejoins by itself.
    if (isOnline && !mdnsUp) {
        mdnsUp = startMdns();
    }

    if (isOnline || isPairing) {
        offline.restart(ms);
        lastRetry = ms;
        return;
    }
    offline.update(ms);
    if (ms - lastRetry >= wifiRetryMs(offline.ms())) {
        lastRetry = ms;
        if (WiFi.getMode() == WIFI_OFF) {
            WiFi.begin();  // restartRadio() could not turn it on again
        } else {
            // Not WiFi.begin(), which does nothing while status() still says
            // "connected". reconnect() always asks the driver to join.
            WiFi.reconnect();
        }
    }
}

bool pairing() { return isPairing; }
PairState pairState() { return provState; }
bool online() { return isOnline; }
bool everOnline() { return joinedOnce; }
uint32_t offlineMs() { return offline.ms(); }
uint32_t sinceFirstOnlineMs() { return sinceFirstOnline.ms(); }
const char* pairingName() { return provName; }
const char* pin() { return pinText; }
const char* hostName() { return host; }

void forgetAndRestart() {
    // The driver must be running, and at boot it isn't yet.
    WiFi.mode(WIFI_STA);
    // Clears only the Wi-Fi driver's own storage, not the "gauge" settings.
    esp_err_t err = esp_wifi_restore();
    if (err != ESP_OK) Serial.printf("Could not clear Wi-Fi: error %d\n", err);
    delay(1000);
    ESP.restart();
}

void restartRadio() {
    if (isPairing || provisioning) return;
    // Arduino's event task rejoins after a drop by itself, which would turn the
    // radio on again halfway through this. The wait lets a rejoin that has
    // already begun finish.
    WiFi.setAutoReconnect(false);
    delay(100);
    if (mdnsUp) MDNS.end();
    mdnsUp = false;  // loop() starts it again once joined
    // The driver reads the saved network from flash when it starts again. The
    // network interface stays, and with it the settings server's port. linkUp
    // follows the events, so it stays right even if the radio won't turn off.
    WiFi.mode(WIFI_OFF);
    delay(100);  // for the last events of the old link
    WiFi.setAutoReconnect(true);
    WiFi.begin();
    lastRetry = millis();
}

void printScanCheck() {
    if (!isPairing) return;
    esp_err_t err = wifi_prov_mgr_wifi_scan_start(true, false, 5, 120);
    delay(500);
    Serial.printf("setup scan: err %d, finished %d, setup sees %u\n", err,
                  wifi_prov_mgr_wifi_scan_finished(), wifi_prov_mgr_wifi_scan_result_count());
}

}  // namespace WifiSetup
