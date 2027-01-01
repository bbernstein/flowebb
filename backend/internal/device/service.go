package device

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/bbernstein/flowebb/backend/internal/models"
	"github.com/rs/zerolog/log"
)

// How long settings last after the last save. The gauge keeps its own copy.
const itemLifetime = 365 * 24 * time.Hour

// ErrUnavailable is returned for any failure that is not the caller's mistake.
// The cause is logged and not passed on.
var ErrUnavailable = errors.New("device settings are unavailable")

// Errors a client may see.
var (
	errInvalidLink     = errors.New("invalid device link")
	errInvalidKey      = errors.New("invalid device key")
	errInvalidScreens  = errors.New("invalid screens")
	errInvalidInterval = errors.New("invalid interval")
	errUnknownStation  = errors.New("unknown station")
)

// What the gauge can do.
var (
	gaugeScreens   = []string{"tide", "moon"}
	gaugeIntervals = []int{10, 30, 60, 300}
)

// Service checks and stores gauge settings.
type Service struct {
	Store    Store
	Stations models.StationFinder
	Now      func() time.Time
}

// Get returns the settings stored under key, or nil if there are none.
func (s *Service) Get(ctx context.Context, key string) (*Settings, error) {
	if !ValidKey(key) {
		return nil, errInvalidKey
	}

	settings, err := s.Store.Get(ctx, key)
	if err != nil {
		return nil, unavailable(err, "Failed to read device settings", key)
	}
	// DynamoDB deletes expired items late.
	if settings == nil || settings.TTL <= s.Now().Unix() {
		return nil, nil
	}
	return settings, nil
}

// Set replaces the settings for the gauge that has secret.
func (s *Service) Set(ctx context.Context, secret, stationID string, screens []string, intervalSeconds int) (*Settings, error) {
	if !ValidSecret(secret) {
		return nil, errInvalidLink
	}
	if !validScreens(screens) {
		return nil, errInvalidScreens
	}
	if !slices.Contains(gaugeIntervals, intervalSeconds) {
		return nil, errInvalidInterval
	}

	key := KeyFor(secret)
	station, err := s.Stations.FindStation(ctx, stationID)
	if errors.Is(err, models.ErrStationNotFound) {
		return nil, errUnknownStation
	}
	if err != nil {
		return nil, unavailable(err, "Failed to find station for device settings", secret, key)
	}

	now := s.Now()
	settings := Settings{
		DeviceKey:       key,
		Version:         newVersion(),
		UpdatedAt:       now.UTC().Format(time.RFC3339),
		StationID:       station.ID,
		StationName:     station.Name,
		Latitude:        station.Latitude,
		Longitude:       station.Longitude,
		StandardOffset:  station.TimeZoneOffset,
		Screens:         slices.Clone(screens),
		IntervalSeconds: intervalSeconds,
		TTL:             now.Add(itemLifetime).Unix(),
	}
	if station.State != nil {
		settings.StationState = *station.State
	}

	if err := s.Store.Put(ctx, settings); err != nil {
		return nil, unavailable(err, "Failed to save device settings", secret, key)
	}
	return &settings, nil
}

// validScreens wants at least one screen the gauge has, with no repeats.
func validScreens(screens []string) bool {
	for i, screen := range screens {
		if !slices.Contains(gaugeScreens, screen) || slices.Contains(screens[:i], screen) {
			return false
		}
	}
	return len(screens) > 0
}

func newVersion() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b) // never fails
	return hex.EncodeToString(b)
}

// unavailable logs err with the sensitive values removed, in case AWS or a
// validation message repeats one, and returns ErrUnavailable.
func unavailable(err error, msg string, sensitive ...string) error {
	text := err.Error()
	for _, value := range sensitive {
		text = strings.ReplaceAll(text, value, "[redacted]")
	}
	log.Error().Str("error", text).Msg(msg)
	return ErrUnavailable
}
