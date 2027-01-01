package graph

import (
	"time"

	"github.com/bbernstein/flowebb/backend/graph/generated"
	"github.com/bbernstein/flowebb/backend/graph/model"
	"github.com/bbernstein/flowebb/backend/internal/device"
	"github.com/bbernstein/flowebb/backend/internal/models"
	"github.com/bbernstein/flowebb/backend/internal/tide"
	"github.com/bbernstein/flowebb/backend/internal/timezone"
)

type Resolver struct {
	TideService   tide.TideService
	StationFinder models.StationFinder
	// Devices stores tide gauge settings; nil means it is not configured.
	Devices *device.Service
	// Now returns the current time; nil means time.Now. Tests set it.
	Now func() time.Time
}

func (r *Resolver) now() time.Time {
	if r.Now != nil {
		return r.Now()
	}
	return time.Now()
}

// currentOffsetSeconds returns the station's UTC offset in effect now,
// including daylight saving time, derived from its coordinates. The NOAA
// standard offset is the fallback when no matching zone is found.
func (r *Resolver) currentOffsetSeconds(s models.Station) int {
	loc := timezone.ForStation(s.Latitude, s.Longitude, s.TimeZoneOffset)
	_, off := r.now().In(loc).Zone()
	return off
}

// deviceSettingsModel leaves out the device key, which no response may carry.
func (r *Resolver) deviceSettingsModel(s *device.Settings) *model.DeviceSettings {
	return &model.DeviceSettings{
		Version:   s.Version,
		UpdatedAt: s.UpdatedAt,
		Station: &model.DeviceStation{
			ID:        s.StationID,
			Name:      s.StationName,
			State:     s.StationState,
			Latitude:  s.Latitude,
			Longitude: s.Longitude,
			TimeZoneOffset: r.currentOffsetSeconds(models.Station{
				Latitude:       s.Latitude,
				Longitude:      s.Longitude,
				TimeZoneOffset: s.StandardOffset,
			}),
		},
		Screens:         s.Screens,
		IntervalSeconds: s.IntervalSeconds,
	}
}

// Ensure Resolver implements the ResolverRoot interface
var _ generated.ResolverRoot = &Resolver{}
