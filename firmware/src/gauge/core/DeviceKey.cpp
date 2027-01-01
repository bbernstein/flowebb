#include "DeviceKey.h"

const char* const DUMMY_SECRET = "AAAAAAAAAAAAAAAAAAAAAA";

namespace {

const char ALPHABET[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
constexpr size_t SECRET_CHARS = 22;
constexpr size_t KEY_CHARS = 32;

// SHA-256 as in FIPS 180-4. Written out here because the chip's own library
// isn't there in the native tests.
constexpr size_t BLOCK = 64;

const uint32_t ROUND[64] = {
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2};

uint32_t rotr(uint32_t x, int n) { return x >> n | x << (32 - n); }

void addBlock(uint32_t h[8], const uint8_t* p) {
    uint32_t w[64];
    for (int i = 0; i < 16; i++, p += 4) {
        w[i] = (uint32_t)p[0] << 24 | (uint32_t)p[1] << 16 | (uint32_t)p[2] << 8 | p[3];
    }
    for (int i = 16; i < 64; i++) {
        const uint32_t s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ w[i - 15] >> 3;
        const uint32_t s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ w[i - 2] >> 10;
        w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    uint32_t v[8];  // a to h in the standard
    for (int i = 0; i < 8; i++) v[i] = h[i];
    for (int i = 0; i < 64; i++) {
        const uint32_t s1 = rotr(v[4], 6) ^ rotr(v[4], 11) ^ rotr(v[4], 25);
        const uint32_t choose = (v[4] & v[5]) ^ (~v[4] & v[6]);
        const uint32_t t1 = v[7] + s1 + choose + ROUND[i] + w[i];
        const uint32_t s0 = rotr(v[0], 2) ^ rotr(v[0], 13) ^ rotr(v[0], 22);
        const uint32_t majority = (v[0] & v[1]) ^ (v[0] & v[2]) ^ (v[1] & v[2]);
        for (int j = 7; j > 0; j--) v[j] = v[j - 1];
        v[4] += t1;
        v[0] = t1 + s0 + majority;
    }
    for (int i = 0; i < 8; i++) h[i] += v[i];
}

}  // namespace

std::string base64url(const uint8_t* data, size_t len) {
    std::string out;
    uint32_t held = 0;
    int bits = 0;
    for (size_t i = 0; i < len; i++) {
        held = held << 8 | data[i];
        for (bits += 8; bits >= 6; bits -= 6) out += ALPHABET[held >> (bits - 6) & 63];
    }
    if (bits > 0) out += ALPHABET[held << (6 - bits) & 63];
    return out;
}

std::string sha256Hex(const std::string& text) {
    // The text, a 1 bit, zeros, and its length in bits in the last 8 bytes.
    std::string padded = text + '\x80';
    while (padded.size() % BLOCK != BLOCK - 8) padded += '\0';
    const uint64_t bitCount = (uint64_t)text.size() * 8;
    for (int shift = 56; shift >= 0; shift -= 8) padded += (char)(bitCount >> shift & 0xFF);

    uint32_t h[8] = {0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};
    for (size_t at = 0; at < padded.size(); at += BLOCK) addBlock(h, (const uint8_t*)padded.data() + at);

    std::string hex;
    for (int i = 0; i < 8; i++) {
        for (int shift = 28; shift >= 0; shift -= 4) hex += "0123456789abcdef"[h[i] >> shift & 15];
    }
    return hex;
}

bool validSecret(const std::string& s) {
    if (s.size() != SECRET_CHARS) return false;
    if (s.find_first_not_of(ALPHABET) != std::string::npos) return false;
    // 22 characters hold 4 bits more than 16 bytes do. Those are always 0.
    const char last = s[SECRET_CHARS - 1];
    return last == 'A' || last == 'Q' || last == 'g' || last == 'w';
}

std::string deviceKey(const std::string& secret) { return sha256Hex(secret).substr(0, KEY_CHARS); }

std::string privateLink(const std::string& secret) { return "https://app.flowebb.com/#d=" + secret; }
