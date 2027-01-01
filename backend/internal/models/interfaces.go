package models

import (
	"context"
	"errors"
)

// ErrStationNotFound means no station has the requested ID, as opposed to the
// station list being unavailable.
var ErrStationNotFound = errors.New("station not found")

type StationFinder interface {
	FindStation(ctx context.Context, stationID string) (*Station, error)
	FindNearestStations(ctx context.Context, lat, lon float64, limit int) ([]Station, error)
}
