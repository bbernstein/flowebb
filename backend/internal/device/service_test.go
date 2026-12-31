package device

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/bbernstein/flowebb/backend/internal/models"
	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type fakeStore struct {
	items          map[string]Settings
	getErr, putErr error
	gets, puts     int
}

func (f *fakeStore) Get(_ context.Context, key string) (*Settings, error) {
	f.gets++
	if f.getErr != nil {
		return nil, f.getErr
	}
	s, ok := f.items[key]
	if !ok {
		return nil, nil
	}
	return &s, nil
}

func (f *fakeStore) Put(_ context.Context, s Settings) error {
	f.puts++
	if f.putErr != nil {
		return f.putErr
	}
	if f.items == nil {
		f.items = map[string]Settings{}
	}
	f.items[s.DeviceKey] = s
	return nil
}

type fakeFinder struct {
	models.StationFinder
	station *models.Station
	err     error
}

func (f *fakeFinder) FindStation(_ context.Context, id string) (*models.Station, error) {
	if f.err != nil {
		return nil, f.err
	}
	if f.station == nil || f.station.ID != id {
		return nil, fmt.Errorf("%w: %s", models.ErrStationNotFound, id)
	}
	return f.station, nil
}

var testNow = time.Date(2026, 12, 31, 4, 30, 0, 0, time.FixedZone("PST", -8*3600))

func seattle() *models.Station {
	state := "WA"
	return &models.Station{
		ID:             "9447130",
		Name:           "Seattle",
		State:          &state,
		Latitude:       47.6026,
		Longitude:      -122.3393,
		TimeZoneOffset: -8 * 3600,
	}
}

func newTestService() (*Service, *fakeStore, *fakeFinder) {
	store := &fakeStore{}
	finder := &fakeFinder{station: seattle()}
	return &Service{Store: store, Stations: finder, Now: func() time.Time { return testNow }}, store, finder
}

func captureLog(t *testing.T) *bytes.Buffer {
	t.Helper()
	var buf bytes.Buffer
	old := log.Logger
	log.Logger = zerolog.New(&buf)
	t.Cleanup(func() { log.Logger = old })
	return &buf
}

func TestServiceSetSaves(t *testing.T) {
	service, store, _ := newTestService()
	screens := []string{"moon", "tide"}

	got, err := service.Set(context.Background(), exampleSecret, "9447130", screens, 300)

	require.NoError(t, err)
	require.NotNil(t, got)
	assert.Regexp(t, `^[0-9a-f]{32}$`, got.Version)
	assert.Equal(t, Settings{
		DeviceKey:       exampleKey,
		Version:         got.Version,
		UpdatedAt:       "2026-12-31T12:30:00Z",
		StationID:       "9447130",
		StationName:     "Seattle",
		StationState:    "WA",
		Latitude:        47.6026,
		Longitude:       -122.3393,
		StandardOffset:  -8 * 3600,
		Screens:         []string{"moon", "tide"},
		IntervalSeconds: 300,
		TTL:             testNow.Add(365 * 24 * time.Hour).Unix(),
	}, *got)
	assert.Equal(t, *got, store.items[exampleKey])

	again, err := service.Set(context.Background(), exampleSecret, "9447130", screens, 300)
	require.NoError(t, err)
	assert.NotEqual(t, got.Version, again.Version)
}

func TestServiceSetAcceptsEveryChoice(t *testing.T) {
	service, _, _ := newTestService()

	for _, screens := range [][]string{{"tide"}, {"moon"}, {"tide", "moon"}} {
		for _, interval := range []int{10, 30, 60, 300} {
			_, err := service.Set(context.Background(), exampleSecret, "9447130", screens, interval)
			assert.NoError(t, err, "%v %d", screens, interval)
		}
	}
}

func TestServiceSetStationWithoutState(t *testing.T) {
	service, _, finder := newTestService()
	finder.station.State = nil

	got, err := service.Set(context.Background(), exampleSecret, "9447130", []string{"tide"}, 60)

	require.NoError(t, err)
	assert.Equal(t, "", got.StationState)
}

func TestServiceSetRejects(t *testing.T) {
	tide := []string{"tide"}
	tests := []struct {
		name     string
		secret   string
		station  string
		screens  []string
		interval int
		want     string
	}{
		{"no screens", exampleSecret, "9447130", nil, 60, "invalid screens"},
		{"repeated screen", exampleSecret, "9447130", []string{"tide", "tide"}, 60, "invalid screens"},
		{"unknown screen", exampleSecret, "9447130", []string{"sun"}, 60, "invalid screens"},
		{"interval 0", exampleSecret, "9447130", tide, 0, "invalid interval"},
		{"interval 45", exampleSecret, "9447130", tide, 45, "invalid interval"},
		{"bad secret", "nope", "9447130", tide, 60, "invalid device link"},
		{"unknown station", exampleSecret, "0000000", tide, 60, "unknown station"},
		{"secret is checked first", "nope", "0000000", nil, 0, "invalid device link"},
		{"screens before interval", exampleSecret, "0000000", nil, 0, "invalid screens"},
		{"interval before station", exampleSecret, "0000000", tide, 0, "invalid interval"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			service, store, _ := newTestService()

			got, err := service.Set(context.Background(), tt.secret, tt.station, tt.screens, tt.interval)

			assert.EqualError(t, err, tt.want)
			assert.Nil(t, got)
			assert.Zero(t, store.puts)
		})
	}
}

func TestServiceSetStationListFailure(t *testing.T) {
	logged := captureLog(t)
	service, store, finder := newTestService()
	finder.err = errors.New("getting station list: NOAA is down")

	got, err := service.Set(context.Background(), exampleSecret, "9447130", []string{"tide"}, 60)

	assert.ErrorIs(t, err, ErrUnavailable)
	assert.Nil(t, got)
	assert.Zero(t, store.puts)
	assert.Contains(t, logged.String(), "NOAA is down")
}

func TestServiceSetStoreFailure(t *testing.T) {
	logged := captureLog(t)
	service, store, _ := newTestService()
	store.putErr = fmt.Errorf("ValidationException: bad item %s from %s", exampleKey, exampleSecret)

	got, err := service.Set(context.Background(), exampleSecret, "9447130", []string{"tide"}, 60)

	assert.Equal(t, ErrUnavailable, err)
	assert.Nil(t, got)
	assert.Contains(t, logged.String(), "ValidationException")
	assert.NotContains(t, logged.String(), exampleKey)
	assert.NotContains(t, logged.String(), exampleSecret)
}

func TestServiceGet(t *testing.T) {
	t.Run("stored", func(t *testing.T) {
		service, _, _ := newTestService()
		saved, err := service.Set(context.Background(), exampleSecret, "9447130", []string{"tide"}, 60)
		require.NoError(t, err)

		got, err := service.Get(context.Background(), exampleKey)

		require.NoError(t, err)
		assert.Equal(t, saved, got)
	})

	t.Run("nothing stored", func(t *testing.T) {
		service, _, _ := newTestService()

		got, err := service.Get(context.Background(), exampleKey)

		assert.NoError(t, err)
		assert.Nil(t, got)
	})

	// DynamoDB deletes expired items late.
	t.Run("expired", func(t *testing.T) {
		for _, ttl := range []int64{testNow.Unix() - 1, testNow.Unix()} {
			service, store, _ := newTestService()
			store.items = map[string]Settings{exampleKey: {DeviceKey: exampleKey, TTL: ttl}}

			got, err := service.Get(context.Background(), exampleKey)

			assert.NoError(t, err)
			assert.Nil(t, got)
		}
	})

	t.Run("store error", func(t *testing.T) {
		logged := captureLog(t)
		service, store, _ := newTestService()
		store.getErr = fmt.Errorf("ResourceNotFoundException for %s", exampleKey)

		got, err := service.Get(context.Background(), exampleKey)

		assert.Equal(t, ErrUnavailable, err)
		assert.Nil(t, got)
		assert.Contains(t, logged.String(), "ResourceNotFoundException")
		assert.NotContains(t, logged.String(), exampleKey)
	})

	t.Run("malformed key", func(t *testing.T) {
		service, store, _ := newTestService()

		got, err := service.Get(context.Background(), exampleSecret)

		assert.EqualError(t, err, "invalid device key")
		assert.Nil(t, got)
		assert.Zero(t, store.gets)
	})
}
