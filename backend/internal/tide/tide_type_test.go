package tide

import (
	"context"
	"testing"
	"time"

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
