#include <unity.h>

#include <cstdint>
#include <string>

#include "gauge/core/DeviceKey.h"

void setUp() {}
void tearDown() {}

// The same example is tested in backend/ and web/, so the three can't drift apart.
static const char* EXAMPLE_SECRET = "AAECAwQFBgcICQoLDA0ODw";
static const char* EXAMPLE_KEY = "5d2611d5a4dd2b40b277dfdb5ecf5b49";

static std::string encode(const std::string& bytes) {
    return base64url((const uint8_t*)bytes.data(), bytes.size());
}

// Published values: FIPS 180-2 and NIST's example files.
void test_sha256_published_values() {
    TEST_ASSERT_EQUAL_STRING("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
                             sha256Hex("").c_str());
    TEST_ASSERT_EQUAL_STRING("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
                             sha256Hex("abc").c_str());
}

// 56 bytes leave no room for the length, so the padding needs a second block.
void test_sha256_padding_spills_into_a_second_block() {
    const std::string text = "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq";
    TEST_ASSERT_EQUAL(56, text.size());
    TEST_ASSERT_EQUAL_STRING("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
                             sha256Hex(text).c_str());
}

// Either side of the padding and block limits. Values from `shasum -a 256`.
void test_sha256_around_the_block_size() {
    TEST_ASSERT_EQUAL_STRING("9f4390f8d30c2dd92ec9f095b65e2b9ae9b0a925a5258e241c9f1e910f734318",
                             sha256Hex(std::string(55, 'a')).c_str());
    TEST_ASSERT_EQUAL_STRING("ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb",
                             sha256Hex(std::string(64, 'a')).c_str());
}

// Bytes over 127 must not be read as negative numbers.
void test_sha256_of_high_bytes() {
    TEST_ASSERT_EQUAL_STRING("a8100ae6aa1940d0b663bb31cd466142ebbdbd5187131b92d93818987832eb89",
                             sha256Hex("\xff").c_str());
}

// From RFC 4648, without the padding.
void test_base64url_lengths() {
    TEST_ASSERT_EQUAL_STRING("", encode("").c_str());
    TEST_ASSERT_EQUAL_STRING("Zg", encode("f").c_str());
    TEST_ASSERT_EQUAL_STRING("Zm8", encode("fo").c_str());
    TEST_ASSERT_EQUAL_STRING("Zm9v", encode("foo").c_str());
    TEST_ASSERT_EQUAL_STRING("Zm9vYg", encode("foob").c_str());
}

// Plain base64 would write + and /, which a link can't carry safely.
void test_base64url_uses_the_url_alphabet() {
    TEST_ASSERT_EQUAL_STRING("-_-_", encode("\xfb\xff\xbf").c_str());
    TEST_ASSERT_EQUAL_STRING("_____w", encode("\xff\xff\xff\xff").c_str());
}

void test_shared_example() {
    uint8_t bytes[SECRET_BYTES];
    for (size_t i = 0; i < SECRET_BYTES; i++) bytes[i] = (uint8_t)i;
    TEST_ASSERT_EQUAL_STRING(EXAMPLE_SECRET, base64url(bytes, sizeof(bytes)).c_str());
    TEST_ASSERT_EQUAL_STRING(EXAMPLE_KEY, deviceKey(EXAMPLE_SECRET).c_str());
}

void test_valid_secrets() {
    TEST_ASSERT_TRUE(validSecret(EXAMPLE_SECRET));
    TEST_ASSERT_TRUE(validSecret("-_-_-_-_-_-_-_-_-_-_-Q"));
    TEST_ASSERT_TRUE(validSecret(DUMMY_SECRET));
    TEST_ASSERT_EQUAL_STRING("AAAAAAAAAAAAAAAAAAAAAA", DUMMY_SECRET);
}

// Whatever the random bytes are, the gauge must accept its own secret.
void test_every_last_byte_gives_a_valid_secret() {
    for (int b = 0; b < 256; b++) {
        TEST_ASSERT_TRUE(validSecret(encode(std::string(SECRET_BYTES, (char)b))));
    }
}

void test_malformed_secrets() {
    TEST_ASSERT_FALSE(validSecret(""));
    TEST_ASSERT_FALSE(validSecret("AAECAwQFBgcICQoLDA0OD"));    // 21 characters
    TEST_ASSERT_FALSE(validSecret("AAECAwQFBgcICQoLDA0ODwA"));  // 23 characters
    TEST_ASSERT_FALSE(validSecret("AAECAwQFBgcICQoLDA0OD+"));
    TEST_ASSERT_FALSE(validSecret("+AECAwQFBgcICQoLDA0ODw"));
    TEST_ASSERT_FALSE(validSecret("/AECAwQFBgcICQoLDA0ODw"));
    TEST_ASSERT_FALSE(validSecret("AAECAwQFBgcICQoLDA0ODB"));  // B holds bits that 16 bytes don't have
    TEST_ASSERT_FALSE(validSecret("AAECAwQFBgcICQoLDA0OD="));
    TEST_ASSERT_FALSE(validSecret(std::string("AAECAwQFBg\0ICQoLDA0ODw", 22)));
}

void test_private_link() {
    TEST_ASSERT_EQUAL_STRING("https://app.flowebb.com/#d=AAECAwQFBgcICQoLDA0ODw", privateLink(EXAMPLE_SECRET).c_str());
    // A 29x29 QR code holds at most 53 characters, and the screen has no room
    // for a larger one.
    TEST_ASSERT_LESS_OR_EQUAL(53, privateLink(DUMMY_SECRET).size());
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_sha256_published_values);
    RUN_TEST(test_sha256_padding_spills_into_a_second_block);
    RUN_TEST(test_sha256_around_the_block_size);
    RUN_TEST(test_sha256_of_high_bytes);
    RUN_TEST(test_base64url_lengths);
    RUN_TEST(test_base64url_uses_the_url_alphabet);
    RUN_TEST(test_shared_example);
    RUN_TEST(test_valid_secrets);
    RUN_TEST(test_every_last_byte_gives_a_valid_secret);
    RUN_TEST(test_malformed_secrets);
    RUN_TEST(test_private_link);
    return UNITY_END();
}
