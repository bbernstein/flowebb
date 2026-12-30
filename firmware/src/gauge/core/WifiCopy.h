#pragma once
// Whether a stored copy of the Wi-Fi driver's settings can be given back to it.
// No Arduino includes, so it runs in the native tests.
#include <cstddef>
#include <cstdint>

// The network name is the first field of the driver's settings, and is empty
// when there is no network. `wanted` is their size in this firmware.
inline bool wifiCopyUsable(const uint8_t* copy, size_t length, size_t wanted) {
    return length > 0 && length == wanted && copy[0] != 0;
}
