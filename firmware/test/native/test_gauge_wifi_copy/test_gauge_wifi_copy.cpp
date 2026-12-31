#include <unity.h>

#include "gauge/core/WifiCopy.h"

void setUp() {}
void tearDown() {}

// The network name comes first, as in the Wi-Fi driver's own struct.
static const uint8_t NAMED[4] = {'h', 0, 0, 0};
static const uint8_t NAMELESS[4] = {0, 'p', 'w', 0};

void test_whole_copy_with_a_name_is_usable() { TEST_ASSERT_TRUE(wifiCopyUsable(NAMED, 4, 4)); }

void test_copy_without_a_name_is_not_usable() { TEST_ASSERT_FALSE(wifiCopyUsable(NAMELESS, 4, 4)); }

// Nothing stored, cut short, or written by firmware with another layout.
void test_copy_of_another_size_is_not_usable() {
    TEST_ASSERT_FALSE(wifiCopyUsable(NAMED, 0, 4));
    TEST_ASSERT_FALSE(wifiCopyUsable(NAMED, 3, 4));
    TEST_ASSERT_FALSE(wifiCopyUsable(NAMED, 5, 4));
    TEST_ASSERT_FALSE(wifiCopyUsable(NAMED, 0, 0));
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_whole_copy_with_a_name_is_usable);
    RUN_TEST(test_copy_without_a_name_is_not_usable);
    RUN_TEST(test_copy_of_another_size_is_not_usable);
    return UNITY_END();
}
