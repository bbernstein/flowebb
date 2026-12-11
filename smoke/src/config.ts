import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Production URLs. Each can be overridden, e.g. to point at a staging copy.
export const API_URL = process.env.SMOKE_API_URL || 'https://api.flowebb.com/graphql';
export const APP_URL = process.env.SMOKE_APP_URL || 'https://app.flowebb.com/';
export const APEX_URL = process.env.SMOKE_APEX_URL || 'https://flowebb.com/';
export const WWW_URL = process.env.SMOKE_WWW_URL || 'https://www.flowebb.com/';
export const APP_ORIGIN = new URL(APP_URL).origin;

// Cape Cod: a location with several nearby NOAA stations.
export const DESKTOP_LOCATION = { latitude: 41.654, longitude: -70.163 };

const firmwareConfig = fileURLToPath(new URL('../../firmware/src/config/config.h', import.meta.url));

/** Extracts TIDE_STATION_ID from the text of firmware/src/config/config.h. */
export function parseStationId(configText: string): string {
  const m = configText.match(/TIDE_STATION_ID\s*=\s*"([^"]+)"/);
  if (!m) throw new Error('TIDE_STATION_ID not found in firmware config');
  return m[1];
}

/** The station the firmware queries, read from the firmware config so the two never drift. */
export function firmwareStationId(): string {
  return parseStationId(readFileSync(firmwareConfig, 'utf8'));
}
