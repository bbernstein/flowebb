#include <unity.h>

#include <string>
#include <vector>

#include "gauge/core/WeekFiles.h"

void setUp() {}
void tearDown() {}

namespace {

constexpr int32_t WEEK = 2900;

TideWeek weekOfTides(int32_t week, int64_t fetchedAt = 1000) {
    TideWeek w;
    w.stationId = "9447130";
    w.week = week;
    w.fetchedAt = fetchedAt;
    w.heights.assign(WEEK_SLOTS, 250);
    return w;
}

void assertCheck(FileCheck want, const std::string& path, bool wasRead, const std::string& bytes,
                 const std::string& station = "9447130") {
    TideWeek out;
    out.week = -5;
    TEST_ASSERT_EQUAL_INT((int)want, (int)checkWeekFile(path, wasRead, bytes, station, out));
    TEST_ASSERT_EQUAL_INT32(want == FileCheck::Good ? WEEK : -5, out.week);
}

}  // namespace

void test_a_whole_week_under_its_own_name_is_good() {
    assertCheck(FileCheck::Good, weekPath(WEEK), true, encodeWeek(weekOfTides(WEEK)));
}

void test_a_file_that_could_not_be_read_is_not_called_bad() {
    assertCheck(FileCheck::Unreadable, weekPath(WEEK), false, "");
    assertCheck(FileCheck::Unreadable, weekPath(WEEK), false, encodeWeek(weekOfTides(WEEK)).substr(0, 100));
}

void test_damaged_bytes_are_bad() {
    std::string bytes = encodeWeek(weekOfTides(WEEK));
    bytes[50] ^= 1;
    assertCheck(FileCheck::Bad, weekPath(WEEK), true, bytes);
    assertCheck(FileCheck::Bad, weekPath(WEEK), true, "");
}

void test_another_station_or_another_name_is_bad() {
    const std::string bytes = encodeWeek(weekOfTides(WEEK));
    assertCheck(FileCheck::Bad, weekPath(WEEK), true, bytes, "8454000");
    assertCheck(FileCheck::Bad, weekPath(WEEK + 1), true, bytes);
}

void test_a_leftover_new_file_is_bad_even_if_it_cannot_be_read() {
    assertCheck(FileCheck::Bad, NEW_WEEK_PATH, true, encodeWeek(weekOfTides(WEEK)));
    assertCheck(FileCheck::Bad, NEW_WEEK_PATH, false, "");
}

// It is left out of what can be read, so it is downloaded again if possible, but
// the file is tried again.
void test_an_unreadable_week_is_kept_apart_until_it_can_be_read() {
    WeekFiles files;
    const TideWeek w = weekOfTides(WEEK);
    files.checked(weekPath(WEEK), FileCheck::Good, w);
    TEST_ASSERT_EQUAL_size_t(1, files.readable().size());

    for (int i = 0; i < 2; i++) {
        files.checked(weekPath(WEEK), FileCheck::Unreadable, TideWeek());
        TEST_ASSERT_EQUAL_size_t(0, files.readable().size());
        TEST_ASSERT_EQUAL_size_t(1, files.all().size());
        TEST_ASSERT_EQUAL_INT32(WEEK, files.all()[0]);
        TEST_ASSERT_FALSE(files.hasCopyOf(w));
    }

    files.checked(weekPath(WEEK), FileCheck::Good, w);
    TEST_ASSERT_EQUAL_size_t(1, files.readable().size());
    TEST_ASSERT_EQUAL_size_t(1, files.all().size());
}

void test_a_download_replaces_an_unreadable_week() {
    WeekFiles files;
    files.checked(weekPath(WEEK), FileCheck::Unreadable, TideWeek());
    files.written(weekOfTides(WEEK));
    TEST_ASSERT_EQUAL_size_t(1, files.readable().size());
    TEST_ASSERT_EQUAL_size_t(1, files.all().size());
}

void test_a_bad_file_is_dropped() {
    WeekFiles files;
    files.checked(weekPath(WEEK), FileCheck::Good, weekOfTides(WEEK));
    files.checked(weekPath(WEEK + 1), FileCheck::Unreadable, TideWeek());
    files.checked(weekPath(WEEK), FileCheck::Bad, TideWeek());
    files.checked(weekPath(WEEK + 1), FileCheck::Bad, TideWeek());
    TEST_ASSERT_EQUAL_size_t(0, files.all().size());
}

void test_deleting_and_clearing_also_forget_unreadable_weeks() {
    WeekFiles files;
    files.checked(weekPath(WEEK), FileCheck::Unreadable, TideWeek());
    files.checked(weekPath(WEEK + 1), FileCheck::Unreadable, TideWeek());
    files.deleted(WEEK);
    TEST_ASSERT_EQUAL_size_t(1, files.all().size());
    files.clear();
    TEST_ASSERT_EQUAL_size_t(0, files.all().size());
}

void test_an_unreadable_file_that_is_not_a_week_is_ignored() {
    WeekFiles files;
    for (const char* path : {"/other.txt", "/w.bin", "/w12.binx", "/w012.bin", "/w99999999999.bin"}) {
        files.checked(path, FileCheck::Unreadable, TideWeek());
    }
    TEST_ASSERT_EQUAL_size_t(0, files.all().size());
    files.checked("/w-1.bin", FileCheck::Unreadable, TideWeek());
    TEST_ASSERT_EQUAL_size_t(1, files.all().size());
}

void test_an_older_file_is_not_a_copy_of_a_newer_download() {
    WeekFiles files;
    TEST_ASSERT_FALSE(files.hasCopyOf(weekOfTides(WEEK, 1000)));
    files.written(weekOfTides(WEEK, 1000));
    TEST_ASSERT_TRUE(files.hasCopyOf(weekOfTides(WEEK, 1000)));
    TEST_ASSERT_FALSE(files.hasCopyOf(weekOfTides(WEEK, 2000)));
}

void test_a_failed_write_counts_only_until_one_works() {
    FlashState flash;
    flash.mounted(true);
    TEST_ASSERT_EQUAL_INT(WEEKS_AHEAD, flash.weeksAhead());

    TEST_ASSERT_TRUE(flash.wrote(false));
    TEST_ASSERT_FALSE(flash.works());
    TEST_ASSERT_EQUAL_INT(1, flash.weeksAhead());
    TEST_ASSERT_TRUE(flash.canTryWriting());

    TEST_ASSERT_TRUE(flash.wrote(true));
    TEST_ASSERT_TRUE(flash.works());
    TEST_ASSERT_EQUAL_INT(WEEKS_AHEAD, flash.weeksAhead());
}

// So that a log line is printed once, not at every attempt.
void test_only_the_first_of_equal_writes_is_a_change() {
    FlashState flash;
    flash.mounted(true);
    TEST_ASSERT_FALSE(flash.wrote(true));
    TEST_ASSERT_TRUE(flash.wrote(false));
    TEST_ASSERT_FALSE(flash.wrote(false));
    TEST_ASSERT_TRUE(flash.wrote(true));
    TEST_ASSERT_FALSE(flash.wrote(true));
}

void test_without_a_mount_nothing_is_tried() {
    FlashState flash;
    TEST_ASSERT_FALSE(flash.canTryWriting());
    flash.mounted(false);
    TEST_ASSERT_FALSE(flash.canTryWriting());
    TEST_ASSERT_FALSE(flash.works());
    TEST_ASSERT_EQUAL_INT(1, flash.weeksAhead());
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_a_whole_week_under_its_own_name_is_good);
    RUN_TEST(test_a_file_that_could_not_be_read_is_not_called_bad);
    RUN_TEST(test_damaged_bytes_are_bad);
    RUN_TEST(test_another_station_or_another_name_is_bad);
    RUN_TEST(test_a_leftover_new_file_is_bad_even_if_it_cannot_be_read);
    RUN_TEST(test_an_unreadable_week_is_kept_apart_until_it_can_be_read);
    RUN_TEST(test_a_download_replaces_an_unreadable_week);
    RUN_TEST(test_a_bad_file_is_dropped);
    RUN_TEST(test_deleting_and_clearing_also_forget_unreadable_weeks);
    RUN_TEST(test_an_unreadable_file_that_is_not_a_week_is_ignored);
    RUN_TEST(test_an_older_file_is_not_a_copy_of_a_newer_download);
    RUN_TEST(test_a_failed_write_counts_only_until_one_works);
    RUN_TEST(test_only_the_first_of_equal_writes_is_a_change);
    RUN_TEST(test_without_a_mount_nothing_is_tried);
    return UNITY_END();
}
