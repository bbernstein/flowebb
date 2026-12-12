package tide

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sort"
	"sync"
	"testing"
	"time"

	"github.com/bbernstein/flowebb/backend/pkg/http/client"

	"github.com/bbernstein/flowebb/backend/internal/models"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestTideTypeFromPredictions(t *testing.T) {
	preds := []models.TidePrediction{
		{Timestamp: 1000, Height: 1.0},
		{Timestamp: 2000, Height: 2.0},
	}

	got := tideTypeFromPredictions(preds, 1500, 1.5)
	require.NotNil(t, got)
	assert.Equal(t, models.TideTypeRising, *got)

	got = tideTypeFromPredictions(preds, 1500, 0.5)
	require.NotNil(t, got)
	assert.Equal(t, models.TideFalling, *got)

	assert.Nil(t, tideTypeFromPredictions(preds, 500, 1.0), "before the first sample")
	assert.Nil(t, tideTypeFromPredictions(preds, 1000, 1.0), "at the first sample")
	assert.Nil(t, tideTypeFromPredictions(preds, 2500, 2.0), "after the last sample")
	assert.Nil(t, tideTypeFromPredictions(nil, 1500, 1.0), "no samples")
}

func TestTideTypeFromExtremes(t *testing.T) {
	extremes := []models.TideExtreme{
		{Timestamp: 1000, Type: models.TideTypeLow, Height: 0.0},
		{Timestamp: 2000, Type: models.TideTypeHigh, Height: 3.0},
		{Timestamp: 3000, Type: models.TideTypeLow, Height: 0.5},
		{Timestamp: 4000, Type: models.TideType("BOGUS"), Height: 1.0},
	}

	got := tideTypeFromExtremes(extremes, 1500)
	require.NotNil(t, got)
	assert.Equal(t, models.TideTypeRising, *got)

	got = tideTypeFromExtremes(extremes, 2500)
	require.NotNil(t, got)
	assert.Equal(t, models.TideFalling, *got)

	assert.Nil(t, tideTypeFromExtremes(extremes, 3500), "next extreme has an unknown type")
	assert.Nil(t, tideTypeFromExtremes(extremes, 500), "before the first extreme")
	assert.Nil(t, tideTypeFromExtremes(extremes, 4500), "after the last extreme")
}

// newTideTypeService serves records only for the local day that contains
// now, so data exists around now but not inside a window on another day.
func newTideTypeService(t *testing.T, stationType string, now time.Time, preds []models.TidePrediction, extremes []models.TideExtreme) *Service {
	t.Helper()
	day := now.Format("2006-01-02")
	return &Service{
		StationFinder: &mockStationFinder2{
			findStationFn: func(context.Context, string) (*models.Station, error) {
				st := createTestStation(-28800)
				st.StationType = &stationType
				return st, nil
			},
		},
		PredictionCache: &mockStationService2{
			getPredictionsFn: func(_ context.Context, _ string, date time.Time) (*models.TidePredictionRecord, error) {
				rec := &models.TidePredictionRecord{
					StationID:   "TEST001",
					Date:        date.Format("2006-01-02"),
					StationType: stationType,
					Predictions: []models.TidePrediction{},
					Extremes:    []models.TideExtreme{},
					LastUpdated: now.Unix(),
					TTL:         now.Add(24 * time.Hour).Unix(),
				}
				if date.In(now.Location()).Format("2006-01-02") == day {
					rec.Predictions = preds
					rec.Extremes = extremes
				}
				return rec, nil
			},
		},
		Now: func() time.Time { return now },
	}
}

// Issue #45: tideType must not be null when "now" lies outside the requested
// window but inside the loaded data (here, a window of the previous day).
func TestTideType_NowOutsideRequestedWindow(t *testing.T) {
	location, err := time.LoadLocation("America/Los_Angeles")
	require.NoError(t, err)
	now := time.Date(2024, time.June, 15, 12, 0, 0, 0, location)
	start := "2024-06-14T00:00:00"
	end := "2024-06-14T23:59:59"

	tests := []struct {
		name    string
		current float64
		want    models.TideType
	}{
		{"rising", 2.0, models.TideTypeRising},
		{"falling", 0.5, models.TideFalling},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			preds := []models.TidePrediction{
				{Timestamp: now.Add(-time.Hour).UnixMilli(), Height: 1.0},
				{Timestamp: now.UnixMilli(), Height: tc.current},
				{Timestamp: now.Add(time.Hour).UnixMilli(), Height: 3.0},
			}
			svc := newTideTypeService(t, "R", now, preds, nil)

			resp, err := svc.GetCurrentTideForStation(context.Background(), "TEST001", &start, &end)
			require.NoError(t, err)
			assert.Empty(t, resp.Predictions, "the window holds none of the samples around now")
			require.NotNil(t, resp.TideType)
			assert.Equal(t, tc.want, *resp.TideType)
		})
	}
}

// When a record has extremes but no predictions, the service builds samples
// for the window only; tideType then comes from the extremes around now.
func TestTideType_ExtremesOnlyNowOutsideRequestedWindow(t *testing.T) {
	location, err := time.LoadLocation("America/Los_Angeles")
	require.NoError(t, err)
	now := time.Date(2024, time.June, 15, 12, 0, 0, 0, location)
	start := "2024-06-14T00:00:00"
	end := "2024-06-14T23:59:59"

	extremes := []models.TideExtreme{
		{Timestamp: now.Add(-3 * time.Hour).UnixMilli(), Type: models.TideTypeHigh, Height: 3.0},
		{Timestamp: now.Add(3 * time.Hour).UnixMilli(), Type: models.TideTypeLow, Height: 0.0},
	}
	svc := newTideTypeService(t, "S", now, nil, extremes)

	resp, err := svc.GetCurrentTideForStation(context.Background(), "TEST001", &start, &end)
	require.NoError(t, err)
	require.NotNil(t, resp.TideType)
	assert.Equal(t, models.TideFalling, *resp.TideType)
}

// recordingDayCache serves predictions and extremes only for the local day
// that contains now, an empty record for each day in serve, and a cache miss
// for any other day. It records every day it is asked for.
type recordingDayCache struct {
	now         time.Time
	stationType string
	preds       []models.TidePrediction
	extremes    []models.TideExtreme
	serve       map[string]bool // extra days answered with an empty record
	missOnNow   bool            // answer now's day with a cache miss

	mu   sync.Mutex
	days []string
}

func (c *recordingDayCache) GetPredictions(_ context.Context, _ string, date time.Time) (*models.TidePredictionRecord, error) {
	day := date.In(c.now.Location()).Format("2006-01-02")
	c.mu.Lock()
	c.days = append(c.days, day)
	c.mu.Unlock()
	isNow := day == c.now.Format("2006-01-02")
	if (isNow && c.missOnNow) || (!isNow && c.serve != nil && !c.serve[day]) {
		return nil, nil
	}
	rec := &models.TidePredictionRecord{
		StationID:   "TEST001",
		Date:        day,
		StationType: c.stationType,
		Predictions: []models.TidePrediction{},
		Extremes:    []models.TideExtreme{},
	}
	if isNow {
		rec.Predictions = c.preds
		rec.Extremes = c.extremes
	}
	return rec, nil
}

func (c *recordingDayCache) SavePredictionsBatch(context.Context, []models.TidePredictionRecord) error {
	return nil
}

func (c *recordingDayCache) requestedDays() []string {
	c.mu.Lock()
	defer c.mu.Unlock()
	days := append([]string(nil), c.days...)
	sort.Strings(days)
	return days
}

func newRecordingService(stationType string, cache *recordingDayCache) *Service {
	return &Service{
		StationFinder: &mockStationFinder2{
			findStationFn: func(context.Context, string) (*models.Station, error) {
				st := createTestStation(-28800)
				st.StationType = &stationType
				return st, nil
			},
		},
		PredictionCache: cache,
		Now:             func() time.Time { return cache.now },
	}
}

func pacificNoon(t *testing.T) time.Time {
	t.Helper()
	location, err := time.LoadLocation("America/Los_Angeles")
	require.NoError(t, err)
	return time.Date(2024, time.June, 15, 12, 0, 0, 0, location)
}

// waterLevel and tideType describe now even for a window that is not near
// now: the service also loads now's day and the next day for them.
func TestCurrentTide_WindowAwayFromNow(t *testing.T) {
	now := pacificNoon(t)
	tests := []struct {
		name       string
		start, end string
		current    float64
		wantType   models.TideType
		wantLevel  float64
		wantLoaded []string
	}{
		{
			name: "future week, rising", start: "2024-06-20T00:00:00", end: "2024-06-27T00:00:00",
			current: 2.0, wantType: models.TideTypeRising, wantLevel: 2.0,
			wantLoaded: []string{"2024-06-15", "2024-06-16", "2024-06-20", "2024-06-21", "2024-06-22", "2024-06-23", "2024-06-24", "2024-06-25", "2024-06-26", "2024-06-27", "2024-06-28"},
		},
		{
			name: "two days ago, falling", start: "2024-06-13T00:00:00", end: "2024-06-13T23:59:59",
			current: 0.5, wantType: models.TideFalling, wantLevel: 0.5,
			wantLoaded: []string{"2024-06-13", "2024-06-14", "2024-06-15", "2024-06-16"},
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			cache := &recordingDayCache{
				now:         now,
				stationType: "R",
				preds: []models.TidePrediction{
					{Timestamp: now.Add(-time.Hour).UnixMilli(), Height: 1.0},
					{Timestamp: now.UnixMilli(), Height: tc.current},
					{Timestamp: now.Add(time.Hour).UnixMilli(), Height: 3.0},
				},
			}
			resp, err := newRecordingService("R", cache).GetCurrentTideForStation(context.Background(), "TEST001", stringPtr(tc.start), stringPtr(tc.end))
			require.NoError(t, err)
			require.NotNil(t, resp.TideType)
			assert.Equal(t, tc.wantType, *resp.TideType)
			require.NotNil(t, resp.WaterLevel)
			assert.InDelta(t, tc.wantLevel, *resp.WaterLevel, 1e-9)
			assert.Equal(t, tc.wantLoaded, cache.requestedDays())
		})
	}
}

// A window whose loaded days already cover now and the next day loads
// nothing extra.
func TestCurrentTide_WindowCoveringNowLoadsNoExtraDays(t *testing.T) {
	now := pacificNoon(t)
	cache := &recordingDayCache{
		now:         now,
		stationType: "R",
		preds: []models.TidePrediction{
			{Timestamp: now.Add(-time.Hour).UnixMilli(), Height: 1.0},
			{Timestamp: now.Add(time.Hour).UnixMilli(), Height: 3.0},
		},
	}
	resp, err := newRecordingService("R", cache).GetCurrentTideForStation(context.Background(), "TEST001", nil, nil)
	require.NoError(t, err)
	require.NotNil(t, resp.TideType)
	assert.Equal(t, models.TideTypeRising, *resp.TideType)
	assert.Equal(t, []string{"2024-06-15", "2024-06-16"}, cache.requestedDays())
}

// Subordinate (type S) stations interpolate extremes, so the extra load also
// takes the day before now.
func TestCurrentTide_SubordinateWindowAwayFromNow(t *testing.T) {
	now := pacificNoon(t)
	cache := &recordingDayCache{
		now:         now,
		stationType: "S",
		extremes: []models.TideExtreme{
			{Timestamp: now.Add(-3 * time.Hour).UnixMilli(), Type: models.TideTypeLow, Height: 0.0},
			{Timestamp: now.Add(3 * time.Hour).UnixMilli(), Type: models.TideTypeHigh, Height: 3.0},
		},
	}
	resp, err := newRecordingService("S", cache).GetCurrentTideForStation(context.Background(), "TEST001", stringPtr("2024-06-20T00:00:00"), stringPtr("2024-06-20T23:59:59"))
	require.NoError(t, err)
	require.NotNil(t, resp.TideType)
	assert.Equal(t, models.TideTypeRising, *resp.TideType)
	require.NotNil(t, resp.WaterLevel)
	assert.InDelta(t, 1.5, *resp.WaterLevel, 1e-9, "midway between the low and the high")
	assert.Equal(t, []string{"2024-06-14", "2024-06-15", "2024-06-16", "2024-06-19", "2024-06-20", "2024-06-21"}, cache.requestedDays())
}

// If now's days cannot be loaded, the request fails rather than returning a
// wrong waterLevel (decision 0020: NOAA failures must not pass as data).
func TestCurrentTide_NowDaysFetchError(t *testing.T) {
	now := pacificNoon(t)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = fmt.Fprint(w, `{"error":{"message":"No data was found"}}`)
	}))
	defer server.Close()

	cache := &recordingDayCache{
		now:         now,
		stationType: "R",
		missOnNow:   true,
		serve:       map[string]bool{"2024-06-20": true, "2024-06-21": true},
	}
	svc := newRecordingService("R", cache)
	svc.HttpClient = client.New(client.Options{BaseURL: server.URL, Timeout: 5 * time.Second})

	_, err := svc.GetCurrentTideForStation(context.Background(), "TEST001", stringPtr("2024-06-20T00:00:00"), stringPtr("2024-06-20T23:59:59"))
	require.Error(t, err)
	assert.Contains(t, err.Error(), "getting predictions for now")
	var noaaErr *NoaaAPIError
	assert.True(t, errors.As(err, &noaaErr), "the NOAA error stays typed: %v", err)
}

func TestCurrentTide_Helper(t *testing.T) {
	preds := []models.TidePrediction{{Timestamp: 1000, Height: 1.0}, {Timestamp: 2000, Height: 3.0}}
	level, typ := currentTide(preds, nil, 1500)
	require.NotNil(t, level)
	assert.InDelta(t, 2.0, *level, 1e-9)
	require.NotNil(t, typ)
	assert.Equal(t, models.TideTypeRising, *typ)

	extremes := []models.TideExtreme{
		{Timestamp: 1000, Type: models.TideTypeHigh, Height: 3.0},
		{Timestamp: 2000, Type: models.TideTypeLow, Height: 1.0},
	}
	level, typ = currentTide(nil, extremes, 1500)
	require.NotNil(t, level)
	assert.InDelta(t, 2.0, *level, 1e-9)
	require.NotNil(t, typ)
	assert.Equal(t, models.TideFalling, *typ)
}
