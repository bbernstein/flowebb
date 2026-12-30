#pragma once
#include <cstdint>

// Wi-Fi details over Bluetooth with Espressif's "ESP BLE Provisioning" app, then
// joining and staying joined. Device only. State changes only in loop(), so
// everything read in one pass agrees.
namespace WifiSetup {
enum class PairState { Waiting, Joining, Refused };

void begin();  // joins the saved network, or starts pairing
void loop();   // retries a lost link

bool pairing();
PairState pairState();
bool online();      // joined and done pairing
bool everOnline();  // since power-up
// Both stop at the maximum instead of wrapping.
uint32_t offlineMs();           // since boot, pairing or the link dropping; 0 while online
uint32_t sinceFirstOnlineMs();  // 0 while never online

const char* pairingName();  // "PROV_XXXXXX"
// Random and new each boot. For the LCD only: never log, print or send it.
const char* pin();
const char* hostName();  // "flowebb-xxxxxx"

// Clears the saved network, keeps the station and screens. Also works before
// begin(). Does not return.
void forgetAndRestart();

// Turns the radio off and on and joins the saved network again, for when nothing
// has answered in a long time. Keeps the clock and everything on the screen. Does
// nothing while pairing. Takes a moment; call only from loop().
void restartRadio();

// Runs the scan the phone app asks for and prints how many networks setup
// found, never their names. Only while pairing.
void printScanCheck();
}  // namespace WifiSetup
