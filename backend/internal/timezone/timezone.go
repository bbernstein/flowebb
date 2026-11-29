// Package timezone maps a station's coordinates to a DST-aware IANA location.
//
// NOAA reports only a whole-hour standard offset (timeZoneCorr) per station,
// which cannot express daylight saving time. This package looks the zone up
// from the station's latitude and longitude, and uses NOAA's offset as a
// safety check: whenever the lookup is missing, is an ocean (Etc/*) zone, or
// disagrees with NOAA's standard offset, it falls back. The fallback is a zone
// with US daylight saving rules at NOAA's standard offset when the lat/lon
// zone is a US DST zone within 2 hours of NOAA's offset (for example stations
// on the Alaska or Florida panhandle borders), and a fixed-offset zone
// otherwise.
package timezone

import (
	"encoding/binary"
	"fmt"
	"math"
	"strings"
	"sync"
	"time"

	// Embed the IANA database so the Lambda does not need OS zoneinfo.
	_ "time/tzdata"

	"github.com/ringsaturn/tzf"
)

var (
	finderOnce sync.Once
	finder     tzf.F
)

// getFinder builds the (costly) tzf finder once. It returns nil if the
// embedded data cannot be loaded, in which case callers fall back.
func getFinder() tzf.F {
	finderOnce.Do(func() {
		f, err := tzf.NewDefaultFinder()
		if err == nil {
			finder = f
		}
	})
	return finder
}

// nearbyOffsetsDeg are probe distances (degrees, roughly 5 to 25 km) used to
// rescue coastal stations whose coordinates fall inside an ocean polygon.
var nearbyOffsetsDeg = []float64{0.05, 0.1, 0.2}

// Warm builds the zone finder so the cost is paid at start-up (for example
// Lambda init) rather than on the first request.
func Warm() { getFinder() }

type cacheKey struct {
	lat, lon  float64
	stdOffset int
}

// locCache memoizes ForStation results. A stations query can map thousands of
// stations, and each uncached lookup may probe the finder many times.
var locCache sync.Map // cacheKey -> *time.Location

// ForStation returns the IANA location for a station. stdOffsetSeconds is
// NOAA's standard (non-DST) offset from UTC and stays authoritative: if no
// land zone with that standard offset is found, a fixed zone is returned.
// Results are memoized per (lat, lon, stdOffsetSeconds).
func ForStation(lat, lon float64, stdOffsetSeconds int) *time.Location {
	// NaN never equals itself, so it cannot be a usable map key.
	if math.IsNaN(lat) || math.IsNaN(lon) {
		return time.FixedZone("", stdOffsetSeconds)
	}
	key := cacheKey{lat, lon, stdOffsetSeconds}
	if v, ok := locCache.Load(key); ok {
		return v.(*time.Location)
	}
	v, _ := locCache.LoadOrStore(key, lookup(lat, lon, stdOffsetSeconds))
	return v.(*time.Location)
}

func lookup(lat, lon float64, stdOffsetSeconds int) *time.Location {
	fallback := time.FixedZone("", stdOffsetSeconds)
	if lat < -90 || lat > 90 || lon < -180 || lon > 180 {
		return fallback
	}
	f := getFinder()
	if f == nil {
		return fallback
	}

	firstLand := ""
	try := func(plat, plon float64) *time.Location {
		loc, name := match(f, plat, plon, stdOffsetSeconds)
		if firstLand == "" {
			firstLand = name
		}
		return loc
	}
	if loc := try(lat, lon); loc != nil {
		return loc
	}
	// The point may sit just offshore. Probe a ring of nearby points for land.
	for _, d := range nearbyOffsetsDeg {
		for _, dir := range [][2]float64{{1, 0}, {-1, 0}, {0, 1}, {0, -1}, {1, 1}, {1, -1}, {-1, 1}, {-1, -1}} {
			plat, plon := lat+dir[0]*d, lon+dir[1]*d
			if plat < -90 || plat > 90 || plon < -180 || plon > 180 {
				continue
			}
			if loc := try(plat, plon); loc != nil {
				return loc
			}
		}
	}
	if usDSTZones[firstLand] {
		if loc, err := time.LoadLocation(firstLand); err == nil &&
			abs(standardOffset(loc)-stdOffsetSeconds) <= maxUSGapSeconds {
			return usRulesZone(stdOffsetSeconds)
		}
	}
	return fallback
}

func abs(x int) int {
	if x < 0 {
		return -x
	}
	return x
}

// maxUSGapSeconds bounds how far NOAA's offset may differ from the lat/lon
// zone's standard offset for the US-rules fallback. A larger gap suggests bad
// data rather than a zone border.
const maxUSGapSeconds = 2 * 3600

// usDSTZones are the IANA zones in the US that observe US daylight saving.
var usDSTZones = map[string]bool{
	"America/New_York": true, "America/Detroit": true,
	"America/Kentucky/Louisville": true, "America/Kentucky/Monticello": true,
	"America/Indiana/Indianapolis": true, "America/Indiana/Vincennes": true,
	"America/Indiana/Winamac": true, "America/Indiana/Marengo": true,
	"America/Indiana/Petersburg": true, "America/Indiana/Vevay": true,
	"America/Indiana/Tell_City": true, "America/Indiana/Knox": true,
	"America/Chicago": true, "America/Menominee": true,
	"America/North_Dakota/Center": true, "America/North_Dakota/New_Salem": true,
	"America/North_Dakota/Beulah": true, "America/Denver": true,
	"America/Boise": true, "America/Los_Angeles": true,
	"America/Anchorage": true, "America/Juneau": true, "America/Sitka": true,
	"America/Metlakatla": true, "America/Yakutat": true, "America/Nome": true,
	"America/Adak": true,
}

// canonicalUSZones maps a whole-hour standard offset to a real IANA zone with
// US DST rules at that offset.
var canonicalUSZones = map[int]string{
	-5 * 3600:  "America/New_York",
	-6 * 3600:  "America/Chicago",
	-7 * 3600:  "America/Denver",
	-8 * 3600:  "America/Los_Angeles",
	-9 * 3600:  "America/Anchorage",
	-10 * 3600: "America/Adak",
}

var usRulesCache sync.Map // int -> *time.Location

// usRulesZone returns a zone with US DST rules (second Sunday of March to
// first Sunday of November, 02:00 local) at the given standard offset. It
// prefers a real IANA zone, else builds one from a POSIX TZ rule, and falls
// back to a fixed zone on any error.
func usRulesZone(std int) *time.Location {
	if v, ok := usRulesCache.Load(std); ok {
		return v.(*time.Location)
	}
	loc := buildUSRulesZone(std)
	v, _ := usRulesCache.LoadOrStore(std, loc)
	return v.(*time.Location)
}

func buildUSRulesZone(std int) *time.Location {
	fixed := time.FixedZone("", std)
	if name, ok := canonicalUSZones[std]; ok {
		if loc, err := time.LoadLocation(name); err == nil {
			return loc
		}
		return fixed
	}
	if abs(std) > 24*3600 {
		return fixed
	}
	posix := fmt.Sprintf("<%s>%s<%s>,M3.2.0,M11.1.0",
		numericAbbrev(std), posixOffset(-std), numericAbbrev(std+3600))
	loc, err := time.LoadLocationFromTZData(posix, tzifWithFooter(std, posix))
	if err != nil {
		return fixed
	}
	return loc
}

// numericAbbrev formats an offset as +hh or +hhmm for a POSIX abbreviation.
func numericAbbrev(off int) string {
	sign := "+"
	if off < 0 {
		sign = "-"
		off = -off
	}
	h, m := off/3600, off%3600/60
	if m == 0 {
		return fmt.Sprintf("%s%02d", sign, h)
	}
	return fmt.Sprintf("%s%02d%02d", sign, h, m)
}

// posixOffset formats a POSIX TZ offset (hours[:minutes], sign inverted by
// the caller).
func posixOffset(off int) string {
	sign := ""
	if off < 0 {
		sign = "-"
		off = -off
	}
	h, m := off/3600, off%3600/60
	if m == 0 {
		return fmt.Sprintf("%s%d", sign, h)
	}
	return fmt.Sprintf("%s%d:%02d", sign, h, m)
}

// tzifWithFooter builds a minimal TZif v2 blob: no transitions, one standard
// type at std, and the POSIX string as the footer that drives all DST rules.
func tzifWithFooter(std int, posix string) []byte {
	block := func() []byte {
		b := []byte("TZif2")
		b = append(b, make([]byte, 15)...)
		for _, n := range []uint32{0, 0, 0, 0, 1, 1} { // isut, isstd, leap, time, type, char
			b = binary.BigEndian.AppendUint32(b, n)
		}
		b = binary.BigEndian.AppendUint32(b, uint32(int32(std)))
		return append(b, 0, 0, 0) // isdst, abbrind, abbreviation NUL
	}
	data := append(block(), block()...)
	data = append(data, '\n')
	data = append(data, posix...)
	return append(data, '\n')
}

// match returns the land zone at the point if its standard offset equals
// stdOffsetSeconds (else nil), along with the land zone's name ("" when the
// point has no land zone).
func match(f tzf.F, lat, lon float64, stdOffsetSeconds int) (*time.Location, string) {
	name := f.GetTimezoneName(lon, lat)
	if name == "" || strings.HasPrefix(name, "Etc/") {
		return nil, ""
	}
	loc, err := time.LoadLocation(name)
	if err != nil || standardOffset(loc) != stdOffsetSeconds {
		return nil, name
	}
	return loc, name
}

// standardOffset returns the zone's standard offset in seconds: the smaller
// of its offsets on 1 January and 1 July of the current year.
func standardOffset(loc *time.Location) int {
	year := time.Now().Year()
	_, jan := time.Date(year, time.January, 1, 0, 0, 0, 0, loc).Zone()
	_, jul := time.Date(year, time.July, 1, 0, 0, 0, 0, loc).Zone()
	return min(jan, jul)
}
