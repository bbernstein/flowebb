package tide

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/bbernstein/flowebb/backend/internal/cache"
	"github.com/bbernstein/flowebb/backend/internal/config"
	"github.com/bbernstein/flowebb/backend/internal/models"
	"github.com/bbernstein/flowebb/backend/internal/timezone"
	"github.com/bbernstein/flowebb/backend/pkg/http/client"
	"github.com/rs/zerolog/log"
	"math"
	"net/http"
	"sort"
	"strconv"
	"time"
)

type ServiceFactory interface {
	NewService(ctx context.Context, httpClient *client.Client, finder models.StationFinder) (*Service, error)
}

type Service struct {
	HttpClient      *client.Client
	StationFinder   models.StationFinder
	PredictionCache cache.CacheService
	// Now returns the current time. Nil means time.Now; tests set a fixed clock.
	Now func() time.Time
}

func (s *Service) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

type DefaultServiceFactory struct{}

func (f *DefaultServiceFactory) NewService(ctx context.Context, httpClient *client.Client, finder models.StationFinder) (*Service, error) {
	return NewService(ctx, httpClient, finder)
}
func NewService(ctx context.Context, httpClient *client.Client, stationFinder models.StationFinder) (*Service, error) {
	if httpClient == nil {
		return nil, fmt.Errorf("http client is required")
	}
	if stationFinder == nil {
		return nil, fmt.Errorf("station finder is required")
	}

	cacheService, err := cache.NewCacheService(ctx, config.GetCacheConfig())
	if err != nil {
		return nil, fmt.Errorf("creating cache service: %w", err)
	}

	return &Service{
		HttpClient:      httpClient,
		StationFinder:   stationFinder,
		PredictionCache: cacheService,
	}, nil
}

func (s *Service) GetCurrentTide(ctx context.Context, lat, lon float64, startTimeStr, endTimeStr *string) (*models.ExtendedTideResponse, error) {
	// validate params
	if lat < -90 || lat > 90 {
		return nil, fmt.Errorf("invalid latitude: %f", lat)
	}
	if lon < -180 || lon > 180 {
		return nil, fmt.Errorf("invalid longitude: %f", lon)
	}
	stations, err := s.StationFinder.FindNearestStations(ctx, lat, lon, 1)
	if err != nil {
		return nil, fmt.Errorf("finding nearest station: %w", err)
	}

	if len(stations) == 0 {
		return nil, fmt.Errorf("no stations found near coordinates")
	}

	response, err := s.GetCurrentTideForStation(ctx, stations[0].ID, startTimeStr, endTimeStr)
	if err != nil {
		return nil, fmt.Errorf("getting current tide: %w", err)
	}

	if err := response.Validate(); err != nil {
		return nil, fmt.Errorf("invalid response data: %w", err)
	}

	return response, nil
}

func (s *Service) GetCurrentTideForStation(ctx context.Context, stationID string, startTimeStr, endTimeStr *string) (*models.ExtendedTideResponse, error) {
	log.Debug().Str("station_id", stationID).Msg("Getting current tide for station")

	localStation, err := s.StationFinder.FindStation(ctx, stationID)
	if err != nil {
		return nil, fmt.Errorf("finding localStation: %w", err)
	}

	// The station's DST-aware zone. NOAA's TimeZoneOffset is the standard
	// offset only, so a fixed zone would be an hour off during DST.
	location := timezone.ForStation(localStation.Latitude, localStation.Longitude, localStation.TimeZoneOffset)
	now := s.now().In(location)

	// Parse start time if provided, otherwise use start of today in localStation's timezone
	var startTime time.Time
	if startTimeStr != nil {
		// Parse local datetime string in localStation's timezone
		var err error
		startTime, err = time.ParseInLocation("2006-01-02T15:04:05", *startTimeStr, location)
		if err != nil {
			return nil, fmt.Errorf("parsing start time: %w", err)
		}
	} else {
		// Use start of today in localStation's timezone
		startTime = time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, location)
	}

	// Parse end time if provided, otherwise use next day
	var endTime time.Time
	if endTimeStr != nil {
		var err error
		endTime, err = time.ParseInLocation("2006-01-02T15:04:05", *endTimeStr, location)
		if err != nil {
			return nil, fmt.Errorf("parsing end time: %w", err)
		}
	} else {
		// don't add an extra day here, we add that to the query below
		endTime = startTime.AddDate(0, 0, 1).Add(-time.Second)
	}

	// Validate date range
	daysDataAllowed := time.Duration(30)
	if endTime.Sub(startTime) > daysDataAllowed*24*time.Hour {
		return nil, NewInvalidRangeError(fmt.Sprintf("date range cannot exceed %d days", daysDataAllowed))
	}

	// Calculate the range of station-local days to load (local midnights).
	useExtremes := localStation.StationType != nil && *localStation.StationType == "S"
	queryStart := localMidnight(startTime, location)
	if useExtremes {
		// For extremes, go back one day for better interpolation
		queryStart = queryStart.AddDate(0, 0, -1)
	}

	// The last day loaded is the day after the end time's local day
	queryEnd := localMidnight(endTime, location).AddDate(0, 0, 1)

	records, err := s.getPredictionsForDateRange(ctx, localStation, queryStart, queryEnd, location)
	if err != nil {
		return nil, fmt.Errorf("getting predictions: %w", err)
	}

	allPredictions, allExtremes := combineRecords(records)
	allPredictions = fillMissingDays(allPredictions, allExtremes, queryStart, queryEnd, location)

	// Filter to requested time range
	startTimestamp := startTime.Unix() * 1000
	endTimestamp := endTime.Unix() * 1000

	// Convert times for filtering while preserving local time meaning
	nowLocal := now.Unix() * 1000 // milliseconds

	// waterLevel and tideType describe now, whatever window was asked for.
	// When the loaded days do not cover now and its neighbours, load those
	// days too, only for the current values (#51, follow-up to #45).
	nowStart := localMidnight(now, location)
	if useExtremes {
		nowStart = nowStart.AddDate(0, 0, -1)
	}
	nowEnd := localMidnight(now, location).AddDate(0, 0, 1)
	currentPredictions, currentExtremes := allPredictions, allExtremes
	if nowStart.Before(queryStart) || nowEnd.After(queryEnd) {
		nowRecords, err := s.getPredictionsForDateRange(ctx, localStation, nowStart, nowEnd, location)
		if err != nil {
			return nil, fmt.Errorf("getting predictions for now: %w", err)
		}
		currentPredictions, currentExtremes = combineRecords(nowRecords)
		currentPredictions = fillMissingDays(currentPredictions, currentExtremes, nowStart, nowEnd, location)
	}
	currentLevel, currentType := currentTide(currentPredictions, currentExtremes, nowLocal)

	if len(allPredictions) == 0 {
		allPredictions = make([]models.TidePrediction, 0)
		log.Debug().Msg("Using extremes for prediction")
		// Generate predictions at 6-minute intervals
		for t := startTimestamp; t <= endTimestamp; t += 6 * 60 * 1000 {
			height := interpolateExtremes(allExtremes, t)
			allPredictions = append(allPredictions, models.TidePrediction{
				Timestamp: t,
				LocalTime: formatLocalTime(t, location),
				Height:    height,
			})
		}
	}

	filteredPredictions := filterTimestamps(allPredictions, startTimestamp, endTimestamp)
	filteredExtremes := filterExtremes(allExtremes, startTimestamp, endTimestamp)

	// Format current time in local timezone for response
	nowStr := now.Format("2006-01-02T15:04:05")
	// The station's UTC offset in effect now (DST-aware)
	_, offsetSeconds := now.Zone()

	response := &models.ExtendedTideResponse{
		ResponseType:          "tide",
		Timestamp:             nowLocal,
		LocalTime:             nowStr, // Add local time string
		WaterLevel:            currentLevel,
		PredictedLevel:        currentLevel,
		NearestStation:        localStation.ID,
		Location:              &localStation.Name,
		Latitude:              localStation.Latitude,
		Longitude:             localStation.Longitude,
		StationDistance:       localStation.Distance,
		TideType:              currentType,
		CalculationMethod:     "NOAA API",
		Extremes:              filteredExtremes,
		Predictions:           filteredPredictions,
		TimeZoneOffsetSeconds: &offsetSeconds,
	}

	if err := response.Validate(); err != nil {
		return nil, fmt.Errorf("invalid response data: %w", err)
	}

	return response, nil
}

// decodeNoaaResponse returns the answer to a request for what, or a
// NoaaAPIError. An error status is reported as such even when the body is not
// JSON, as with the HTML pages of NOAA's gateway.
func decodeNoaaResponse(resp *client.Response, what string) (*models.NoaaResponse, error) {
	var noaaResp models.NoaaResponse
	err := json.Unmarshal(resp.Body, &noaaResp)
	if err == nil && noaaResp.Error != nil {
		return nil, NewNoaaAPIError(noaaResp.Error.Message, nil)
	}
	if resp.StatusCode >= http.StatusBadRequest {
		return nil, NewNoaaAPIError(fmt.Sprintf("HTTP status %d for %s", resp.StatusCode, what), nil)
	}
	if err != nil {
		return nil, NewNoaaAPIError(fmt.Sprintf("error decoding %s response", what), err)
	}
	return &noaaResp, nil
}

func (s *Service) fetchNoaaPredictions(ctx context.Context, stationID, startDate, endDate string, location *time.Location) ([]models.TidePrediction, error) {
	resp, err := s.HttpClient.Get(ctx, fmt.Sprintf("/api/prod/datagetter"+
		"?station=%s&begin_date=%s&end_date=%s&product=predictions&datum=MLLW"+
		"&units=english&time_zone=gmt&format=json&interval=6",
		stationID, startDate, endDate))
	if err != nil {
		return nil, NewNoaaAPIError("error making HTTP request for predictions", err)
	}

	log.Debug().Msgf("Fetched predictions from noaa: station=%s begin_date=%s end_date=%s",
		stationID, startDate, endDate)

	noaaResp, err := decodeNoaaResponse(resp, "predictions")
	if err != nil {
		return nil, err
	}

	predictions := make([]models.TidePrediction, len(noaaResp.Predictions))
	for i, p := range noaaResp.Predictions {
		timestamp, err := parseNoaaTime(p.Time)
		if err != nil {
			return nil, err
		}

		height, err := strconv.ParseFloat(p.Height, 64)
		if err != nil {
			return nil, fmt.Errorf("parsing height %s: %w", p.Height, err)
		}

		predictions[i] = models.TidePrediction{
			Timestamp: timestamp,
			LocalTime: formatLocalTime(timestamp, location),
			Height:    height,
		}
	}

	return predictions, nil
}

func (s *Service) fetchNoaaExtremes(ctx context.Context, stationID, startDate, endDate string, location *time.Location) ([]models.TideExtreme, error) {
	resp, err := s.HttpClient.Get(ctx, fmt.Sprintf("/api/prod/datagetter"+
		"?station=%s&begin_date=%s&end_date=%s&product=predictions&datum=MLLW"+
		"&units=english&time_zone=gmt&format=json&interval=hilo",
		stationID, startDate, endDate))
	if err != nil {
		return nil, NewNoaaAPIError("error making HTTP request for extremes", err)
	}

	log.Debug().Msgf("Fetched extremes from noaa: station=%s begin_date=%s end_date=%s",
		stationID, startDate, endDate)

	noaaResp, err := decodeNoaaResponse(resp, "extremes")
	if err != nil {
		return nil, err
	}

	extremes := make([]models.TideExtreme, len(noaaResp.Predictions))
	for i, p := range noaaResp.Predictions {
		timestamp, err := parseNoaaTime(p.Time)
		if err != nil {
			return nil, err
		}

		height, err := strconv.ParseFloat(p.Height, 64)
		if err != nil {
			return nil, fmt.Errorf("parsing height %s: %w", p.Height, err)
		}

		var tideType models.TideType
		if p.Type != nil {
			if *p.Type == "H" {
				tideType = models.TideTypeHigh
			} else {
				tideType = models.TideTypeLow
			}
		}

		extremes[i] = models.TideExtreme{
			Type:      tideType,
			Timestamp: timestamp,
			LocalTime: formatLocalTime(timestamp, location),
			Height:    height,
		}
	}

	return extremes, nil
}

// Helper functions for interpolation and filtering

func interpolatePredictions(predictions []models.TidePrediction, timestamp int64) float64 {
	if len(predictions) == 0 {
		return 0
	}

	// Find the two predictions that bracket the requested timestamp
	idx := findNearestIndex(predictions, timestamp)
	if idx <= 0 {
		return predictions[0].Height
	}
	if idx >= len(predictions) {
		return predictions[len(predictions)-1].Height
	}

	// Linear interpolation
	p1 := predictions[idx-1]
	p2 := predictions[idx]
	ratio := float64(timestamp-p1.Timestamp) / float64(p2.Timestamp-p1.Timestamp)
	return p1.Height + (p2.Height-p1.Height)*ratio
}

func interpolateExtremes(extremes []models.TideExtreme, timestamp int64) float64 {
	if len(extremes) == 0 {
		return 0
	}

	// Find the two extremes that bracket the requested timestamp
	idx := findNearestExtremeIndex(extremes, timestamp)
	if idx <= 0 {
		return extremes[0].Height
	}
	if idx >= len(extremes) {
		return extremes[len(extremes)-1].Height
	}

	// Cubic spline interpolation for smoother transitions between extremes
	e1 := extremes[idx-1]
	e2 := extremes[idx]
	t := float64(timestamp-e1.Timestamp) / float64(e2.Timestamp-e1.Timestamp)

	// Hermite interpolation
	h00 := 2*math.Pow(t, 3) - 3*math.Pow(t, 2) + 1
	h10 := math.Pow(t, 3) - 2*math.Pow(t, 2) + t
	h01 := -2*math.Pow(t, 3) + 3*math.Pow(t, 2)
	h11 := math.Pow(t, 3) - math.Pow(t, 2)

	// Approximate tangents using neighboring points
	m1 := 0.0
	m2 := 0.0
	if idx > 1 {
		m1 = (e2.Height - extremes[idx-2].Height) / float64(e2.Timestamp-extremes[idx-2].Timestamp)
	}
	if idx < len(extremes)-1 {
		m2 = (extremes[idx+1].Height - e1.Height) / float64(extremes[idx+1].Timestamp-e1.Timestamp)
	}

	return h00*e1.Height + h10*m1*float64(e2.Timestamp-e1.Timestamp) +
		h01*e2.Height + h11*m2*float64(e2.Timestamp-e1.Timestamp)
}

// getPredictionsForDateRange returns one record per local day from startDate
// to endDate, from the cache or NOAA. Days fetched while a NOAA request failed
// are returned but not cached, and may lack predictions or extremes. If the
// first day lacks predictions for that reason, a record with only the extremes
// of the day before startDate comes first, to interpolate from.
func (s *Service) getPredictionsForDateRange(ctx context.Context, station *models.Station, startDate, endDate time.Time, location *time.Location) ([]*models.TidePredictionRecord, error) {
	// Get list of dates in the range
	var dates []time.Time
	for d := startDate; !d.After(endDate); d = d.AddDate(0, 0, 1) {
		dates = append(dates, d)
	}

	// Try to get all dates from cache first
	var cachedRecords []*models.TidePredictionRecord
	var missingDates []time.Time

	log.Debug().Times("dates", dates).Msg("Checking cache for predictions on dates")

	for _, date := range dates {
		record, err := s.PredictionCache.GetPredictions(ctx, station.ID, date)
		if err != nil {
			log.Error().Err(err).
				Str("station_id", station.ID).
				Time("date", date).
				Msg("Error getting predictions from cache")
		}

		if record != nil {
			cachedRecords = append(cachedRecords, record)
		} else {
			missingDates = append(missingDates, date)
		}
	}

	log.Debug().Times("missing_dates", missingDates).Msg("Missing dates from cache")
	log.Debug().Int("cached_records", len(cachedRecords)).Msg("Cached records")

	// If we have all dates cached, return them
	if len(missingDates) == 0 {
		log.Debug().
			Str("station_id", station.ID).
			Int("num_days", len(dates)).
			Msg("Complete cache hit for date range")
		return cachedRecords, nil
	}

	// Find the min and max dates that need fetching
	minDate := missingDates[0]
	maxDate := missingDates[0]
	for _, date := range missingDates[1:] {
		if date.Before(minDate) {
			minDate = date
		}
		if date.After(maxDate) {
			maxDate = date
		}
	}

	// Fetch from NOAA API for the full range that includes missing dates
	log.Debug().
		Str("station_id", station.ID).
		Time("min_date", minDate).
		Time("max_date", maxDate).
		Int("missing_days", len(missingDates)).
		Msg("Fetching missing dates from NOAA")

	// NOAA is queried in GMT with time-qualified bounds that cover the
	// missing local days exactly: from the first day's local midnight to one
	// minute before the local midnight after the last day.
	startStr := noaaGMTBound(minDate)
	endStr := noaaGMTBound(maxDate.AddDate(0, 0, 1).Add(-time.Minute))

	// NOAA has no 6-minute predictions for subordinate (type S) stations and
	// answers with an error, so for them a predictions error is not a failure.
	subordinate := station.StationType != nil && *station.StationType == "S"

	predictions, err := s.fetchNoaaPredictions(ctx, station.ID, startStr, endStr, location)
	complete := err == nil || subordinate
	var dayBefore *time.Time
	if err != nil {
		// don't return error, we can interpolate from extremes instead
		log.Warn().Err(err).
			Str("station-id", station.ID).
			Msg("Error fetching predictions from NOAA")
	}
	if !complete && minDate.Equal(startDate) {
		// No loaded day precedes the first one, so also get the extremes
		// that come before its first high or low.
		d := startDate.AddDate(0, 0, -1)
		dayBefore = &d
		startStr = noaaGMTBound(d)
	}

	extremes, err := s.fetchNoaaExtremes(ctx, station.ID, startStr, endStr, location)
	if err != nil {
		complete = false
		log.Warn().Err(err).
			Str("station-id", station.ID).
			Msg("Error fetching extremes from NOAA")
		if len(predictions) == 0 {
			return nil, err
		}
	}

	// Group predictions and extremes by day
	predictionsByDay := make(map[string][]models.TidePrediction)
	extremesByDay := make(map[string][]models.TideExtreme)

	for _, p := range predictions {
		day := time.Unix(p.Timestamp/1000, 0).In(location).Format("2006-01-02")
		predictionsByDay[day] = append(predictionsByDay[day], p)
	}

	for _, e := range extremes {
		day := time.Unix(e.Timestamp/1000, 0).In(location).Format("2006-01-02")
		extremesByDay[day] = append(extremesByDay[day], e)
	}

	// Create and save cache records for missing dates
	var newRecords []*models.TidePredictionRecord
	for _, date := range missingDates {
		dateStr := date.Format("2006-01-02")
		dayExtremes := extremesByDay[dateStr]
		if dayExtremes == nil {
			log.Debug().Str("station_id", station.ID).
				Str("date", dateStr).
				Msg("No extremes for date")
			dayExtremes = make([]models.TideExtreme, 0)
		}
		record := &models.TidePredictionRecord{
			StationID:   station.ID,
			Date:        dateStr,
			StationType: *station.StationType,
			Predictions: predictionsByDay[dateStr],
			Extremes:    dayExtremes,
		}
		newRecords = append(newRecords, record)
	}

	// Save new records to cache asynchronously. Days from a failed request are
	// not saved, so the next request asks NOAA again (#55).
	if complete {
		go func(records []*models.TidePredictionRecord) {
			recordsToSave := make([]models.TidePredictionRecord, len(records))
			for i, r := range records {
				recordsToSave[i] = *r
			}

			if err := s.PredictionCache.SavePredictionsBatch(context.Background(), recordsToSave); err != nil {
				log.Error().Err(err).
					Str("station_id", station.ID).
					Int("record_count", len(records)).
					Msg("Error saving predictions to cache")
			}
		}(newRecords)
	}

	// Combine cached and new records
	allRecords := append(cachedRecords, newRecords...)
	if dayBefore != nil {
		dateStr := dayBefore.Format("2006-01-02")
		allRecords = append(allRecords, &models.TidePredictionRecord{
			StationID:   station.ID,
			Date:        dateStr,
			StationType: *station.StationType,
			Extremes:    extremesByDay[dateStr],
		})
	}

	// Sort records by date
	sort.Slice(allRecords, func(i, j int) bool {
		return allRecords[i].Date < allRecords[j].Date
	})

	return allRecords, nil
}

// combineRecords merges the predictions and extremes of records, each sorted
// by timestamp. The predictions are nil when no record has any.
func combineRecords(records []*models.TidePredictionRecord) ([]models.TidePrediction, []models.TideExtreme) {
	var predictions []models.TidePrediction
	var extremes []models.TideExtreme
	for _, record := range records {
		predictions = append(predictions, record.Predictions...)
		extremes = append(extremes, record.Extremes...)
	}
	sort.Slice(predictions, func(i, j int) bool {
		return predictions[i].Timestamp < predictions[j].Timestamp
	})
	sort.Slice(extremes, func(i, j int) bool {
		return extremes[i].Timestamp < extremes[j].Timestamp
	})
	return predictions, extremes
}

// fillMissingDays adds 6-minute samples interpolated from the extremes for
// each local day from firstDay to lastDay (local midnights) that has no
// predictions, so that such a day is not a hole. It returns the predictions
// unchanged when there are none at all, because the callers then interpolate
// the extremes directly, or when there are no extremes.
func fillMissingDays(predictions []models.TidePrediction, extremes []models.TideExtreme, firstDay, lastDay time.Time, location *time.Location) []models.TidePrediction {
	if len(predictions) == 0 || len(extremes) == 0 {
		return predictions
	}
	filled := predictions
	for day := firstDay; !day.After(lastDay); day = day.AddDate(0, 0, 1) {
		start := day.UnixMilli()
		end := day.AddDate(0, 0, 1).UnixMilli()
		idx := findNearestIndex(predictions, start)
		if idx < len(predictions) && predictions[idx].Timestamp < end {
			continue
		}
		for t := start; t < end; t += (6 * time.Minute).Milliseconds() {
			filled = append(filled, models.TidePrediction{
				Timestamp: t,
				LocalTime: formatLocalTime(t, location),
				Height:    interpolateExtremes(extremes, t),
			})
		}
	}
	sort.Slice(filled, func(i, j int) bool {
		return filled[i].Timestamp < filled[j].Timestamp
	})
	return filled
}

// currentTide returns the level and direction at timestamp. It uses the
// predictions when there are any, and otherwise interpolates the extremes.
func currentTide(predictions []models.TidePrediction, extremes []models.TideExtreme, timestamp int64) (*float64, *models.TideType) {
	if len(predictions) == 0 {
		log.Debug().Msg("Using extremes for the current tide")
		level := interpolateExtremes(extremes, timestamp)
		return &level, tideTypeFromExtremes(extremes, timestamp)
	}
	log.Debug().Msg("Using predictions for the current tide")
	level := interpolatePredictions(predictions, timestamp)
	return &level, tideTypeFromPredictions(predictions, timestamp, level)
}

// tideTypeFromPredictions returns RISING or FALLING by comparing level (the
// interpolated height at timestamp) with the sample before timestamp. It
// returns nil when the predictions do not bracket timestamp.
func tideTypeFromPredictions(predictions []models.TidePrediction, timestamp int64, level float64) *models.TideType {
	idx := findNearestIndex(predictions, timestamp)
	if idx <= 0 || idx >= len(predictions) {
		return nil
	}
	t := models.TideFalling
	if level > predictions[idx-1].Height {
		t = models.TideTypeRising
	}
	return &t
}

// tideTypeFromExtremes returns RISING when the next extreme after timestamp
// is a high and FALLING when it is a low. It returns nil when the extremes do
// not bracket timestamp.
func tideTypeFromExtremes(extremes []models.TideExtreme, timestamp int64) *models.TideType {
	idx := findNearestExtremeIndex(extremes, timestamp)
	if idx <= 0 || idx >= len(extremes) {
		return nil
	}
	var t models.TideType
	switch extremes[idx].Type {
	case models.TideTypeHigh:
		t = models.TideTypeRising
	case models.TideTypeLow:
		t = models.TideFalling
	default:
		return nil
	}
	return &t
}

func findNearestIndex(predictions []models.TidePrediction, timestamp int64) int {
	return sort.Search(len(predictions), func(i int) bool {
		return predictions[i].Timestamp >= timestamp
	})
}

func findNearestExtremeIndex(extremes []models.TideExtreme, timestamp int64) int {
	return sort.Search(len(extremes), func(i int) bool {
		return extremes[i].Timestamp >= timestamp
	})
}

func filterTimestamps(predictions []models.TidePrediction, start, end int64) []models.TidePrediction {
	var filtered []models.TidePrediction
	for _, p := range predictions {
		if p.Timestamp >= start && p.Timestamp <= end {
			filtered = append(filtered, p)
		}
	}
	return filtered
}

func filterExtremes(extremes []models.TideExtreme, start, end int64) []models.TideExtreme {
	var filtered []models.TideExtreme
	for _, extreme := range extremes {
		if extreme.Timestamp >= start && extreme.Timestamp <= end {
			filtered = append(filtered, extreme)
		}
	}
	return filtered
}

// localMidnight returns midnight at the start of t's calendar day in loc.
func localMidnight(t time.Time, loc *time.Location) time.Time {
	t = t.In(loc)
	return time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, loc)
}

// noaaGMTBound formats t as a NOAA begin_date/end_date in GMT
// ("yyyyMMdd HH:mm"), with the space URL-encoded.
func noaaGMTBound(t time.Time) string {
	return t.UTC().Format("20060102") + "%20" + t.UTC().Format("15:04")
}

func parseNoaaTime(timeStr string) (int64, error) {
	// NOAA time format is "2006-01-02 15:04". Requests use time_zone=gmt,
	// so every time is UTC.
	t, err := time.ParseInLocation("2006-01-02 15:04", timeStr, time.UTC)
	if err != nil {
		return 0, fmt.Errorf("parsing time %s: %w", timeStr, err)
	}
	return t.UnixMilli(), nil
}

func formatLocalTime(timestamp int64, location *time.Location) string {
	t := time.Unix(timestamp/1000, 0).In(location)
	return t.Format("2006-01-02T15:04:05")
}
