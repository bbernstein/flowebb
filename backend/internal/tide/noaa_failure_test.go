package tide

import (
	"context"
	"errors"
	"fmt"
	"math"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/bbernstein/flowebb/backend/internal/models"
	"github.com/bbernstein/flowebb/backend/pkg/http/client"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Issue #55: a failed NOAA request must not be cached as a day without data,
// and a day without predictions must not be a hole in the response.

// waveHeight is the true tide of waveNoaa: highs of 9 ft at 03:00 and 15:00
// UTC, lows of 1 ft at 09:00 and 21:00 UTC.
func waveHeight(t time.Time) float64 {
	hours := float64(t.Unix()%(12*3600)) / 3600
	return 5 + 4*math.Cos(2*math.Pi*(hours-3)/12)
}

// waveNoaa answers datagetter requests from waveHeight. fail, when set, may
// replace the answer to a request, by interval ("6" or "hilo").
type waveNoaa struct {
	fail func(interval string) (*client.Response, error)
}

func (f *waveNoaa) get(_ context.Context, path string) (*client.Response, error) {
	u, err := url.Parse(path)
	if err != nil {
		return nil, err
	}
	q := u.Query()
	interval := q.Get("interval")
	if f.fail != nil {
		if resp, err := f.fail(interval); resp != nil || err != nil {
			return resp, err
		}
	}
	begin, err := time.ParseInLocation("20060102 15:04", q.Get("begin_date"), time.UTC)
	if err != nil {
		return nil, err
	}
	end, err := time.ParseInLocation("20060102 15:04", q.Get("end_date"), time.UTC)
	if err != nil {
		return nil, err
	}
	var items []string
	for t := begin; !t.After(end); t = t.Add(6 * time.Minute) {
		kind := ""
		if interval == "hilo" {
			if t.Minute() != 0 || t.Hour()%6 != 3 {
				continue
			}
			kind = `,"type":"H"`
			if t.Hour()%12 == 9 {
				kind = `,"type":"L"`
			}
		}
		items = append(items, fmt.Sprintf(`{"t":%q,"v":"%.3f"%s}`, t.Format("2006-01-02 15:04"), waveHeight(t), kind))
	}
	return &client.Response{StatusCode: 200, Body: []byte(`{"predictions":[` + strings.Join(items, ",") + `]}`)}, nil
}

// failInterval fails the requests for one interval with a network error.
func failInterval(interval string) func(string) (*client.Response, error) {
	return func(got string) (*client.Response, error) {
		if got == interval {
			return nil, errors.New("connection reset")
		}
		return nil, nil
	}
}

// answerInterval gives a fixed answer to the requests for one interval.
func answerInterval(interval string, status int, body string) func(string) (*client.Response, error) {
	return func(got string) (*client.Response, error) {
		if got == interval {
			return &client.Response{StatusCode: status, Body: []byte(body)}, nil
		}
		return nil, nil
	}
}

// dayCache is an in-memory CacheService.
type dayCache struct {
	mu    sync.Mutex
	days  map[string]models.TidePredictionRecord
	saved chan struct{}
}

func newDayCache() *dayCache {
	return &dayCache{days: map[string]models.TidePredictionRecord{}, saved: make(chan struct{}, 16)}
}

func (c *dayCache) GetPredictions(_ context.Context, _ string, date time.Time) (*models.TidePredictionRecord, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if rec, ok := c.days[date.Format("2006-01-02")]; ok {
		return &rec, nil
	}
	return nil, nil
}

func (c *dayCache) SavePredictionsBatch(_ context.Context, records []models.TidePredictionRecord) error {
	c.mu.Lock()
	for _, rec := range records {
		c.days[rec.Date] = rec
	}
	c.mu.Unlock()
	c.saved <- struct{}{}
	return nil
}

func (c *dayCache) get(day string) (models.TidePredictionRecord, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	rec, ok := c.days[day]
	return rec, ok
}

func (c *dayCache) waitSaved(t *testing.T) {
	t.Helper()
	select {
	case <-c.saved:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for a cache save")
	}
}

// requireNoSave gives an asynchronous save time to happen, and fails if it does.
func (c *dayCache) requireNoSave(t *testing.T) {
	t.Helper()
	select {
	case <-c.saved:
		t.Fatal("incomplete days were saved to the cache")
	case <-time.After(100 * time.Millisecond):
	}
}

// newWaveService returns a Boston station of the given type at noon local
// time on 2026-07-02, with the given local days already cached in full.
func newWaveService(t *testing.T, stationType string, cachedDays ...string) (*Service, *waveNoaa, *dayCache) {
	t.Helper()
	station := bostonStation
	station.stype = stationType
	noaa := &waveNoaa{}
	cache := newDayCache()
	svc := &Service{
		HttpClient:      &client.Client{GetFunc: noaa.get},
		StationFinder:   station.finder(),
		PredictionCache: cache,
		Now:             func() time.Time { return time.Date(2026, 7, 2, 16, 0, 0, 0, time.UTC) },
	}
	loc, err := time.LoadLocation("America/New_York")
	require.NoError(t, err)
	st, err := svc.StationFinder.FindStation(context.Background(), station.id)
	require.NoError(t, err)
	for _, day := range cachedDays {
		d, err := time.ParseInLocation("2006-01-02", day, loc)
		require.NoError(t, err)
		_, err = svc.getPredictionsForDateRange(context.Background(), st, d, d, loc)
		require.NoError(t, err)
		cache.waitSaved(t)
	}
	return svc, noaa, cache
}

func getWave(t *testing.T, svc *Service, startDay, endDay string) *models.ExtendedTideResponse {
	t.Helper()
	resp, err := svc.GetCurrentTideForStation(context.Background(), bostonStation.id,
		stringPtr(startDay+"T00:00:00"), stringPtr(endDay+"T23:59:59"))
	require.NoError(t, err)
	return resp
}

// requireWave checks that the predictions are whole days of 6-minute samples
// that follow the true tide.
func requireWave(t *testing.T, resp *models.ExtendedTideResponse, days int) {
	t.Helper()
	require.Equal(t, days*240, len(resp.Predictions), "number of samples") // Len would print them all
	assertSixMinuteSteps(t, resp)
	for _, p := range resp.Predictions {
		require.InDelta(t, waveHeight(time.UnixMilli(p.Timestamp)), p.Height, 0.2, "height at %s", p.LocalTime)
	}
}

// requireCurrentWave checks waterLevel and tideType at 16:00 UTC, one hour
// after a high.
func requireCurrentWave(t *testing.T, svc *Service, resp *models.ExtendedTideResponse) {
	t.Helper()
	require.NotNil(t, resp.WaterLevel)
	assert.InDelta(t, waveHeight(svc.now()), *resp.WaterLevel, 0.2)
	require.NotNil(t, resp.TideType)
	assert.Equal(t, models.TideFalling, *resp.TideType)
}

func TestNoaaFailure_PredictionsFailBetweenCachedDays(t *testing.T) {
	svc, noaa, cache := newWaveService(t, "R", "2026-07-01", "2026-07-03", "2026-07-04")
	noaa.fail = failInterval("6")

	resp := getWave(t, svc, "2026-07-01", "2026-07-03")
	requireWave(t, resp, 3)
	requireCurrentWave(t, svc, resp)
	cache.requireNoSave(t)

	// The next request asks NOAA again, and caches the real predictions.
	noaa.fail = nil
	requireWave(t, getWave(t, svc, "2026-07-01", "2026-07-03"), 3)
	cache.waitSaved(t)
	rec, ok := cache.get("2026-07-02")
	require.True(t, ok)
	assert.Len(t, rec.Predictions, 240)
	assert.Len(t, rec.Extremes, 4)
}

// The first loaded day has no cached day before it, so the samples before its
// first high or low need the highs and lows of the day before.
func TestNoaaFailure_PredictionsFailOnFirstDay(t *testing.T) {
	svc, noaa, cache := newWaveService(t, "R", "2026-07-03")
	noaa.fail = failInterval("6")

	resp := getWave(t, svc, "2026-07-02", "2026-07-02")
	requireWave(t, resp, 1)
	requireCurrentWave(t, svc, resp)
	assert.Len(t, resp.Extremes, 4, "only the requested day's highs and lows")
	cache.requireNoSave(t)
}

// waterLevel and tideType come from a separate load when the window is away
// from now; a hole in those days must be filled as well.
func TestNoaaFailure_PredictionsFailOnNowDayOutsideWindow(t *testing.T) {
	svc, noaa, cache := newWaveService(t, "R", "2026-07-03", "2026-07-20", "2026-07-21")
	noaa.fail = failInterval("6")

	resp := getWave(t, svc, "2026-07-20", "2026-07-20")
	requireWave(t, resp, 1)
	requireCurrentWave(t, svc, resp)
	cache.requireNoSave(t)
}

func TestNoaaFailure_ExtremesFail(t *testing.T) {
	svc, noaa, cache := newWaveService(t, "R", "2026-07-03")
	noaa.fail = failInterval("hilo")

	resp := getWave(t, svc, "2026-07-02", "2026-07-02")
	requireWave(t, resp, 1)
	requireCurrentWave(t, svc, resp)
	cache.requireNoSave(t)
}

// An HTTP error whose JSON body has no "error" object is a failure too, not
// an empty answer.
func TestNoaaFailure_HTTPErrorStatusIsNotAnEmptyAnswer(t *testing.T) {
	for _, interval := range []string{"6", "hilo"} {
		t.Run(interval, func(t *testing.T) {
			svc, noaa, cache := newWaveService(t, "R", "2026-07-03")
			noaa.fail = answerInterval(interval, 503, `{"message":"Service Unavailable"}`)

			requireWave(t, getWave(t, svc, "2026-07-02", "2026-07-02"), 1)
			cache.requireNoSave(t)
		})
	}
}

// Subordinate stations never have 6-minute predictions: NOAA answers 200 with
// an error body. Their days are complete with highs and lows only, however
// the predictions request fails.
func TestNoaaFailure_SubordinateStationIsStillCached(t *testing.T) {
	noData := `{"error": {"message":"No Predictions data was found. Please make sure the Datum input is valid."}}`
	tests := map[string]func(string) (*client.Response, error){
		"no data answer": answerInterval("6", 200, noData),
		"network error":  failInterval("6"),
	}
	for name, fail := range tests {
		t.Run(name, func(t *testing.T) {
			svc, noaa, cache := newWaveService(t, "S")
			noaa.fail = fail

			resp := getWave(t, svc, "2026-07-02", "2026-07-02")
			requireWave(t, resp, 1)
			requireCurrentWave(t, svc, resp)
			cache.waitSaved(t)
			for _, day := range []string{"2026-07-01", "2026-07-02", "2026-07-03"} {
				rec, ok := cache.get(day)
				require.True(t, ok, "day %s", day)
				assert.Empty(t, rec.Predictions)
				assert.Len(t, rec.Extremes, 4)
			}
		})
	}
}

func TestDecodeNoaaResponse(t *testing.T) {
	tests := map[string]struct {
		status  int
		body    string
		wantErr string
	}{
		"HTML error page":            {504, "<html>504</html>", "NOAA API error: HTTP status 504 for extremes"},
		"HTML with status 200":       {200, "<html>", "NOAA API error: error decoding extremes response"},
		"error object with status":   {400, `{"error":{"message":"bad datum"}}`, "NOAA API error: bad datum"},
		"error status, valid answer": {503, `{"predictions":[]}`, "NOAA API error: HTTP status 503 for extremes"},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			_, err := decodeNoaaResponse(&client.Response{StatusCode: tt.status, Body: []byte(tt.body)}, "extremes")
			require.ErrorContains(t, err, tt.wantErr)
		})
	}
}
