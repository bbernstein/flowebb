#pragma once
// The gauge's private link, and the key that FlowEbb stores its settings under.
// Whoever has the secret can change the gauge, so never log, print or serve a
// secret, key or link. No Arduino includes, so it runs in the native tests.
#include <cstddef>
#include <cstdint>
#include <string>

constexpr size_t SECRET_BYTES = 16;  // random bytes in a secret

std::string base64url(const uint8_t* data, size_t len);  // unpadded
std::string sha256Hex(const std::string&);

// 22 characters that are exactly what base64url gives for SECRET_BYTES bytes.
bool validSecret(const std::string&);

// The API and the website calculate it the same way. It can read the gauge's
// settings but not change them.
std::string deviceKey(const std::string& secret);

// The website address that links a browser to this gauge. The part after # is
// never sent to a server.
std::string privateLink(const std::string& secret);

// A valid secret that belongs to no gauge, for screenshots.
extern const char* const DUMMY_SECRET;
