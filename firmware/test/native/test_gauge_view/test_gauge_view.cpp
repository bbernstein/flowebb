#include <unity.h>

#include "gauge/core/View.h"

void setUp() {}
void tearDown() {}

// A healthy, settled device: online, station saved earlier, clock set, a screen ready.
static ViewInputs settled() {
    ViewInputs in;
    in.pairing = false;
    in.online = true;
    in.everOnline = true;
    in.clockSet = true;
    in.hasStation = true;
    in.stationSavedThisBoot = false;
    in.anyScreenReady = true;
    in.tideTried = true;
    in.offlineMs = 0;
    in.sinceFirstOnlineMs = 60000;
    return in;
}

void test_settled_shows_screens() { TEST_ASSERT_EQUAL(View::Screens, chooseView(settled())); }

void test_pairing_wins_over_everything() {
    ViewInputs in = settled();
    in.pairing = true;
    in.hasStation = false;
    in.clockSet = false;
    TEST_ASSERT_EQUAL(View::Pairing, chooseView(in));
}

void test_no_station_online_asks_to_choose() {
    ViewInputs in = settled();
    in.hasStation = false;
    in.clockSet = false;
    TEST_ASSERT_EQUAL(View::ChooseStation, chooseView(in));
}

void test_never_online_joins_then_cant_join() {
    ViewInputs in = settled();
    in.online = false;
    in.everOnline = false;
    in.sinceFirstOnlineMs = 0;
    in.anyScreenReady = false;
    in.offlineMs = 29999;
    TEST_ASSERT_EQUAL(View::Joining, chooseView(in));
    in.offlineMs = 30000;
    TEST_ASSERT_EQUAL(View::CantJoin, chooseView(in));
}

void test_never_online_with_saved_tides_shows_screens() {
    ViewInputs in = settled();
    in.online = false;
    in.everOnline = false;
    in.sinceFirstOnlineMs = 0;
    in.offlineMs = 5000;
    TEST_ASSERT_EQUAL(View::Screens, chooseView(in));
    in.offlineMs = 600000;
    TEST_ASSERT_EQUAL(View::Screens, chooseView(in));
}

void test_never_online_without_clock_cant_join() {
    ViewInputs in = settled();
    in.online = false;
    in.everOnline = false;
    in.sinceFirstOnlineMs = 0;
    in.clockSet = false;
    in.offlineMs = 30000;
    TEST_ASSERT_EQUAL(View::CantJoin, chooseView(in));
}

void test_offline_without_station_joins_then_cant_join() {
    ViewInputs in = settled();
    in.online = false;
    in.hasStation = false;
    in.offlineMs = 29999;
    TEST_ASSERT_EQUAL(View::Joining, chooseView(in));
    in.offlineMs = 30000;
    TEST_ASSERT_EQUAL(View::CantJoin, chooseView(in));
}

void test_clock_not_set_gets_time() {
    ViewInputs in = settled();
    in.clockSet = false;
    TEST_ASSERT_EQUAL(View::GettingTime, chooseView(in));
}

void test_no_time_after_two_minutes_needs_internet() {
    ViewInputs in = settled();
    in.clockSet = false;
    in.sinceFirstOnlineMs = 119999;
    TEST_ASSERT_EQUAL(View::GettingTime, chooseView(in));
    in.sinceFirstOnlineMs = 120000;
    TEST_ASSERT_EQUAL(View::NeedsInternet, chooseView(in));
}

void test_reminder_beats_slow_clock() {
    ViewInputs in = settled();
    in.clockSet = false;
    in.sinceFirstOnlineMs = 19999;
    TEST_ASSERT_EQUAL(View::SettingsReminder, chooseView(in));
    in.sinceFirstOnlineMs = 20000;
    TEST_ASSERT_EQUAL(View::GettingTime, chooseView(in));
}

void test_reminder_for_first_twenty_seconds() {
    ViewInputs in = settled();
    in.sinceFirstOnlineMs = 19999;
    TEST_ASSERT_EQUAL(View::SettingsReminder, chooseView(in));
    in.sinceFirstOnlineMs = 20000;
    TEST_ASSERT_EQUAL(View::Screens, chooseView(in));
}

void test_no_reminder_when_station_saved_this_boot() {
    ViewInputs in = settled();
    in.sinceFirstOnlineMs = 5000;
    in.stationSavedThisBoot = true;
    TEST_ASSERT_EQUAL(View::Screens, chooseView(in));
}

void test_loading_then_no_tides() {
    ViewInputs in = settled();
    in.anyScreenReady = false;
    in.tideTried = false;
    TEST_ASSERT_EQUAL(View::LoadingTides, chooseView(in));
    in.tideTried = true;
    TEST_ASSERT_EQUAL(View::NoTides, chooseView(in));
}

void test_link_drop_after_setup_keeps_screens() {
    ViewInputs in = settled();
    in.online = false;
    in.offlineMs = 600000;
    TEST_ASSERT_EQUAL(View::Screens, chooseView(in));
}

void test_station_saved_this_boot_still_waits_for_the_clock() {
    ViewInputs in = settled();
    in.sinceFirstOnlineMs = 5000;
    in.stationSavedThisBoot = true;
    in.clockSet = false;
    TEST_ASSERT_EQUAL(View::GettingTime, chooseView(in));
}

void test_link_drop_during_the_reminder_keeps_it() {
    ViewInputs in = settled();
    in.online = false;
    in.offlineMs = 3000;
    in.sinceFirstOnlineMs = 8000;
    TEST_ASSERT_EQUAL(View::SettingsReminder, chooseView(in));
}

// ---- rotate ----

static const bool ALL[3] = {true, true, true};

void test_rotate_first_call_picks_first_ready() {
    Rotation r;
    const bool ready[3] = {false, true, true};
    TEST_ASSERT_EQUAL(1, rotate(r, ready, 3, 1000, 5000));
    TEST_ASSERT_EQUAL(1, r.current);
    TEST_ASSERT_EQUAL_UINT32(1000, r.shownAt);
}

void test_rotate_stays_then_moves_on_at_interval() {
    Rotation r;
    TEST_ASSERT_EQUAL(0, rotate(r, ALL, 3, 0, 5000));
    TEST_ASSERT_EQUAL(0, rotate(r, ALL, 3, 4999, 5000));
    TEST_ASSERT_EQUAL(1, rotate(r, ALL, 3, 5000, 5000));
    TEST_ASSERT_EQUAL_UINT32(5000, r.shownAt);
    TEST_ASSERT_EQUAL(1, rotate(r, ALL, 3, 9999, 5000));
    TEST_ASSERT_EQUAL(2, rotate(r, ALL, 3, 10000, 5000));
}

void test_rotate_wraps() {
    Rotation r;
    rotate(r, ALL, 3, 0, 1000);
    rotate(r, ALL, 3, 1000, 1000);
    TEST_ASSERT_EQUAL(2, rotate(r, ALL, 3, 2000, 1000));
    TEST_ASSERT_EQUAL(0, rotate(r, ALL, 3, 3000, 1000));
}

void test_rotate_single_ready_never_changes() {
    Rotation r;
    const bool ready[3] = {false, true, false};
    TEST_ASSERT_EQUAL(1, rotate(r, ready, 3, 0, 1000));
    TEST_ASSERT_EQUAL(1, rotate(r, ready, 3, 1000, 1000));
    TEST_ASSERT_EQUAL(1, rotate(r, ready, 3, 50000, 1000));
}

void test_rotate_skips_unready() {
    Rotation r;
    const bool ready[4] = {true, false, false, true};
    TEST_ASSERT_EQUAL(0, rotate(r, ready, 4, 0, 1000));
    TEST_ASSERT_EQUAL(3, rotate(r, ready, 4, 1000, 1000));
    TEST_ASSERT_EQUAL(0, rotate(r, ready, 4, 2000, 1000));
}

void test_rotate_leaves_unready_current_at_once() {
    Rotation r;
    TEST_ASSERT_EQUAL(0, rotate(r, ALL, 3, 0, 5000));
    const bool ready[3] = {false, false, true};
    TEST_ASSERT_EQUAL(2, rotate(r, ready, 3, 100, 5000));
    TEST_ASSERT_EQUAL_UINT32(100, r.shownAt);
}

void test_rotate_none_ready_then_recovers() {
    Rotation r;
    const bool none[3] = {false, false, false};
    TEST_ASSERT_EQUAL(-1, rotate(r, none, 3, 0, 1000));
    TEST_ASSERT_EQUAL(-1, r.current);
    TEST_ASSERT_EQUAL(-1, rotate(r, none, 0, 10, 1000));
    const bool one[3] = {false, true, false};
    TEST_ASSERT_EQUAL(1, rotate(r, one, 3, 20, 1000));
}

void test_rotate_across_millis_wrap() {
    Rotation r;
    r.current = 0;
    r.shownAt = 0xFFFFFFF0u;
    TEST_ASSERT_EQUAL(0, rotate(r, ALL, 3, 0xFFFFFFF0u + 4999u, 5000));
    // 0xFFFFFFF0 + 5000 wraps past zero to 4984.
    TEST_ASSERT_EQUAL(1, rotate(r, ALL, 3, 4984u, 5000));
    TEST_ASSERT_EQUAL_UINT32(4984u, r.shownAt);
}

void test_rotate_out_of_range_current_never_indexes_past_count() {
    // The list shrank from 5 screens to 2 while screen 4 was showing.
    Rotation r;
    r.current = 4;
    r.shownAt = 0;
    const bool ready[2] = {true, true};
    int shown = rotate(r, ready, 2, 100, 5000);
    TEST_ASSERT_TRUE(shown >= 0 && shown < 2);
    TEST_ASSERT_EQUAL(shown, r.current);
    // And with none ready it must not read ready[] at all.
    r.current = 4;
    const bool none[2] = {false, false};
    TEST_ASSERT_EQUAL(-1, rotate(r, none, 2, 200, 5000));
    // Shrunk to nothing.
    r.current = 3;
    TEST_ASSERT_EQUAL(-1, rotate(r, none, 0, 300, 5000));
}

// ---- onPowerUp ----

void test_power_up_counts_short_runs() {
    BootDecision d = onPowerUp(0, true);
    TEST_ASSERT_FALSE(d.forgetWifi);
    TEST_ASSERT_EQUAL(1, d.shortRuns);
    d = onPowerUp(2, true);
    TEST_ASSERT_FALSE(d.forgetWifi);
    TEST_ASSERT_EQUAL(3, d.shortRuns);
}

void test_power_up_forgets_wifi_on_fourth() {
    BootDecision d = onPowerUp(3, true);
    TEST_ASSERT_TRUE(d.forgetWifi);
    TEST_ASSERT_EQUAL(0, d.shortRuns);
}

void test_not_power_on_resets_count() {
    BootDecision d = onPowerUp(2, false);
    TEST_ASSERT_FALSE(d.forgetWifi);
    TEST_ASSERT_EQUAL(0, d.shortRuns);
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_settled_shows_screens);
    RUN_TEST(test_pairing_wins_over_everything);
    RUN_TEST(test_no_station_online_asks_to_choose);
    RUN_TEST(test_never_online_joins_then_cant_join);
    RUN_TEST(test_never_online_with_saved_tides_shows_screens);
    RUN_TEST(test_never_online_without_clock_cant_join);
    RUN_TEST(test_offline_without_station_joins_then_cant_join);
    RUN_TEST(test_clock_not_set_gets_time);
    RUN_TEST(test_no_time_after_two_minutes_needs_internet);
    RUN_TEST(test_reminder_beats_slow_clock);
    RUN_TEST(test_reminder_for_first_twenty_seconds);
    RUN_TEST(test_no_reminder_when_station_saved_this_boot);
    RUN_TEST(test_loading_then_no_tides);
    RUN_TEST(test_link_drop_after_setup_keeps_screens);
    RUN_TEST(test_station_saved_this_boot_still_waits_for_the_clock);
    RUN_TEST(test_link_drop_during_the_reminder_keeps_it);
    RUN_TEST(test_rotate_first_call_picks_first_ready);
    RUN_TEST(test_rotate_stays_then_moves_on_at_interval);
    RUN_TEST(test_rotate_wraps);
    RUN_TEST(test_rotate_single_ready_never_changes);
    RUN_TEST(test_rotate_skips_unready);
    RUN_TEST(test_rotate_leaves_unready_current_at_once);
    RUN_TEST(test_rotate_none_ready_then_recovers);
    RUN_TEST(test_rotate_across_millis_wrap);
    RUN_TEST(test_rotate_out_of_range_current_never_indexes_past_count);
    RUN_TEST(test_power_up_counts_short_runs);
    RUN_TEST(test_power_up_forgets_wifi_on_fourth);
    RUN_TEST(test_not_power_on_resets_count);
    return UNITY_END();
}
