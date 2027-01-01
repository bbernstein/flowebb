// The exact query shapes the clients send. Keep these in step with
// firmware/src/services/TideService.cpp, firmware/src/gauge/core/DeviceSettings.cpp,
// web/src/context/*Context.tsx and web/src/context/deviceSettings.ts.

export const FIRMWARE_TIDES_QUERY = `query GetTides($stationId: ID!, $startDateTime: String!, $endDateTime: String!) {
  tides(
    stationId: $stationId
    startDateTime: $startDateTime
    endDateTime: $endDateTime
  ) {
    localTime
    waterLevel
    tideType
    timeZoneOffsetSeconds
    extremes {
      type
      timestamp
      height
    }
  }
}`;

export const WEB_STATIONS_QUERY = `query GetStations($lat: Float!, $lon: Float!, $limit: Int) {
  stations(lat: $lat, lon: $lon, limit: $limit) {
    id
    name
    state
    region
    distance
    latitude
    longitude
    source
    capabilities
    timeZoneOffset
  }
}`;

export const WEB_TIDES_QUERY = `query GetTides($stationId: ID!, $startDateTime: String!, $endDateTime: String!) {
  tides(stationId: $stationId, startDateTime: $startDateTime, endDateTime: $endDateTime) {
    localTime
    waterLevel
    nearestStation
    tideType
    timeZoneOffsetSeconds
    predictions {
      localTime
      timestamp
      height
    }
    extremes {
      localTime
      type
      timestamp
      height
    }
  }
}`;

export const GAUGE_DEVICE_SETTINGS_QUERY = `query GetDeviceSettings($key: String!) {
  deviceSettings(key: $key) {
    version
    station {
      id
      name
      state
      latitude
      timeZoneOffset
    }
    screens
    intervalSeconds
  }
}`;

export const WEB_DEVICE_SETTINGS_QUERY = `query GetDeviceSettings($key: String!) {
  deviceSettings(key: $key) {
    version
    updatedAt
    screens
    intervalSeconds
    station {
      id
      name
      state
    }
  }
}`;
