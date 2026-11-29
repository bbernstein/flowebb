package timezone

import (
	"math"
	"testing"
	"time"
)

const hour = 3600

func TestForStation_DSTAwareZones(t *testing.T) {
	tests := []struct {
		name      string
		lat, lon  float64
		stdOffset int
		wantZone  string
		dst       bool
	}{
		{"Boston", 42.3601, -71.0589, -5 * hour, "America/New_York", true},
		{"San Francisco", 37.8063, -122.4659, -8 * hour, "America/Los_Angeles", true},
		{"Honolulu", 21.3067, -157.8670, -10 * hour, "Pacific/Honolulu", false},
		{"Guam", 13.4443, 144.7937, 10 * hour, "Pacific/Guam", false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			loc := ForStation(tt.lat, tt.lon, tt.stdOffset)
			if loc.String() != tt.wantZone {
				t.Fatalf("zone = %q, want %q", loc.String(), tt.wantZone)
			}
			_, winter := time.Date(2025, 1, 15, 12, 0, 0, 0, loc).Zone()
			_, summer := time.Date(2025, 7, 15, 12, 0, 0, 0, loc).Zone()
			if got := min(winter, summer); got != tt.stdOffset {
				t.Errorf("standard offset = %d, want %d", got, tt.stdOffset)
			}
			if (winter != summer) != tt.dst {
				t.Errorf("observes DST = %v, want %v", winter != summer, tt.dst)
			}
		})
	}
}

func TestForStation_FallbackOffshore(t *testing.T) {
	// Mid North Pacific: only Etc/* ocean zones exist there.
	loc := ForStation(30.0, -150.0, -10*hour)
	assertFixed(t, loc, -10*hour)
}

func TestForStation_FallbackOnMismatchedCorrection(t *testing.T) {
	// Boston coordinates but NOAA says UTC-8: NOAA stays authoritative.
	loc := ForStation(42.3601, -71.0589, -8*hour)
	assertFixed(t, loc, -8*hour)
}

func TestForStation_CoastalOceanPointRescued(t *testing.T) {
	// Massachusetts Bay point that tzf places in an Etc/GMT+5 ocean polygon; a nearby land probe rescues it.
	loc := ForStation(42.30, -70.00, -5*hour)
	if loc.String() != "America/New_York" {
		t.Errorf("zone = %q, want America/New_York", loc.String())
	}
}

func TestForStation_InvalidCoordinates(t *testing.T) {
	loc := ForStation(999, 999, 3*hour)
	assertFixed(t, loc, 3*hour)
}

func TestStandardOffset(t *testing.T) {
	ny, _ := time.LoadLocation("America/New_York")
	if got := standardOffset(ny); got != -5*hour {
		t.Errorf("New York = %d", got)
	}
	syd, _ := time.LoadLocation("Australia/Sydney") // southern-hemisphere DST
	if got := standardOffset(syd); got != 10*hour {
		t.Errorf("Sydney = %d", got)
	}
}

func assertFixed(t *testing.T, loc *time.Location, offset int) {
	t.Helper()
	if loc == nil {
		t.Fatal("nil location")
	}
	_, got := time.Date(2025, 7, 1, 0, 0, 0, 0, loc).Zone()
	_, got2 := time.Date(2025, 1, 1, 0, 0, 0, 0, loc).Zone()
	if got != offset || got2 != offset {
		t.Errorf("offsets = %d/%d, want fixed %d (zone %q)", got2, got, offset, loc.String())
	}
}

func TestForStation_Memoized(t *testing.T) {
	a := ForStation(42.3601, -71.0589, -5*hour)
	b := ForStation(42.3601, -71.0589, -5*hour)
	if a != b {
		t.Fatal("repeat call returned a different *time.Location")
	}
	c := ForStation(42.3601, -71.0589, -6*hour)
	if c == a {
		t.Fatal("different std offset must not share a cache entry")
	}
	n1 := ForStation(math.NaN(), 0, 3*hour)
	if _, off := time.Now().In(n1).Zone(); off != 3*hour {
		t.Fatalf("NaN fallback offset = %d", off)
	}
}

func TestWarm_BuildsFinder(t *testing.T) {
	Warm()
	if getFinder() == nil {
		t.Fatal("finder not built")
	}
}

func offsetAt(loc *time.Location, y int, m time.Month, d int) int {
	_, off := time.Date(y, m, d, 12, 0, 0, 0, loc).Zone()
	return off
}

func TestForStation_USFallbackNamedZones(t *testing.T) {
	tests := []struct {
		name      string
		lat, lon  float64
		stdOffset int
		wantZone  string
	}{
		{"Okaloosa Island 8729547", 30.3914, -86.5932, -5 * hour, "America/New_York"},
		{"Dog Island 8728408", 29.8100, -84.5850, -6 * hour, "America/Chicago"},
		{"North side 9462144", 52.6817, -170.7070, -9 * hour, "America/Anchorage"},
		{"Nikolski 9462450", 52.9406, -168.8713, -10 * hour, "America/Adak"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			loc := ForStation(tt.lat, tt.lon, tt.stdOffset)
			if loc.String() != tt.wantZone {
				t.Fatalf("zone = %q, want %q", loc.String(), tt.wantZone)
			}
			if got := offsetAt(loc, 2027, time.January, 15); got != tt.stdOffset {
				t.Errorf("winter offset = %d, want %d", got, tt.stdOffset)
			}
			if got := offsetAt(loc, 2027, time.July, 1); got != tt.stdOffset+hour {
				t.Errorf("summer offset = %d, want %d", got, tt.stdOffset+hour)
			}
		})
	}
}

func TestForStation_USFallbackSynthesized(t *testing.T) {
	tests := []struct {
		name      string
		lat, lon  float64
		stdOffset int
	}{
		{"Stebbins 9468151", 63.5250, -162.2930, -11 * hour},
		{"Guantanamo Bay TEC4667", 19.9000, -75.1500, -4 * hour},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			loc := ForStation(tt.lat, tt.lon, tt.stdOffset)
			if got := offsetAt(loc, 2027, time.January, 15); got != tt.stdOffset {
				t.Errorf("winter offset = %d, want %d", got, tt.stdOffset)
			}
			if got := offsetAt(loc, 2027, time.July, 1); got != tt.stdOffset+hour {
				t.Errorf("summer offset = %d, want %d", got, tt.stdOffset+hour)
			}
		})
	}
}

func TestForStation_USFallbackTransitions(t *testing.T) {
	loc := ForStation(63.5250, -162.2930, -11*hour)
	spring := time.Date(2027, 3, 14, 12, 59, 0, 0, time.UTC).In(loc)
	if got := spring.Format("15:04"); got != "01:59" {
		t.Fatalf("before spring: %s, want 01:59", got)
	}
	spring = time.Date(2027, 3, 14, 13, 0, 0, 0, time.UTC).In(loc)
	if got := spring.Format("15:04"); got != "03:00" {
		t.Errorf("after spring: %s, want 03:00", got)
	}
	_, off := time.Date(2027, 11, 7, 11, 59, 0, 0, time.UTC).In(loc).Zone()
	if off != -10*hour {
		t.Errorf("before fall offset = %d, want %d", off, -10*hour)
	}
	_, off = time.Date(2027, 11, 7, 12, 0, 0, 0, time.UTC).In(loc).Zone()
	if off != -11*hour {
		t.Errorf("after fall offset = %d, want %d", off, -11*hour)
	}
}

func TestForStation_NonUSMismatchStaysFixed(t *testing.T) {
	// Port Royal, Jamaica: lat/lon zone is America/Jamaica (no US rules).
	assertFixed(t, ForStation(17.9333, -76.8500, -6*hour), -6*hour)
}

func TestForStation_MidPacificStaysFixed(t *testing.T) {
	assertFixed(t, ForStation(30, -150, -8*hour), -8*hour)
}

func TestForStation_BostonUnchanged(t *testing.T) {
	if got := ForStation(42.3601, -71.0589, -5*hour).String(); got != "America/New_York" {
		t.Errorf("zone = %q", got)
	}
}

func TestUSRulesZone_CanonicalOffsets(t *testing.T) {
	want := map[int]string{
		-5: "America/New_York", -6: "America/Chicago", -7: "America/Denver",
		-8: "America/Los_Angeles", -9: "America/Anchorage", -10: "America/Adak",
	}
	for h, name := range want {
		if got := usRulesZone(h * hour).String(); got != name {
			t.Errorf("usRulesZone(%d h) = %q, want %q", h, got, name)
		}
	}
}

func TestUSRulesZone_HalfHourAndMemoized(t *testing.T) {
	std := -9*hour - 1800
	loc := usRulesZone(std)
	if got := offsetAt(loc, 2027, time.January, 15); got != std {
		t.Errorf("winter = %d, want %d", got, std)
	}
	if got := offsetAt(loc, 2027, time.July, 1); got != std+hour {
		t.Errorf("summer = %d, want %d", got, std+hour)
	}
	if loc != usRulesZone(std) {
		t.Error("expected memoized pointer")
	}
	if got := loc.String(); got != "<-0930>9:30<-0830>,M3.2.0,M11.1.0" {
		t.Errorf("name = %q", got)
	}
}

func TestUSRulesZone_PositiveHalfHour(t *testing.T) {
	std := 5*hour + 1800
	loc := usRulesZone(std)
	if got := loc.String(); got != "<+0530>-5:30<+0630>,M3.2.0,M11.1.0" {
		t.Errorf("name = %q", got)
	}
	if got := offsetAt(loc, 2027, time.January, 15); got != std {
		t.Errorf("winter = %d, want %d", got, std)
	}
}

func TestUSRulesZone_InvalidFallsBackToFixed(t *testing.T) {
	assertFixed(t, usRulesZone(30*hour), 30*hour)
}
