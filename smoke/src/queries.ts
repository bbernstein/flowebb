// The exact query shapes the clients send. Keep these in step with
// firmware/src/services/TideService.cpp and web/src/context/*Context.tsx.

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
