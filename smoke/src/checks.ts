// Pure helpers for the smoke test. They take plain data so the unit tests can
// cover them without a browser or network.
//
// Assert shape and non-emptiness only: NOAA data changes, so never assert
// particular stations or tide values.

export interface GraphQLResponse {
  data?: Record<string, unknown> | null;
  errors?: unknown[];
}

const TIDE_TYPES = ['RISING', 'FALLING'];

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}
function isStr(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0;
}
function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
}

/** Returns the problems found in a GraphQL response envelope. */
export function envelopeProblems(body: GraphQLResponse, field: string): string[] {
  const problems: string[] = [];
  if (body.errors && body.errors.length > 0) problems.push(`GraphQL errors: ${JSON.stringify(body.errors).slice(0, 300)}`);
  if (!body.data || body.data[field] == null) problems.push(`data.${field} is missing`);
  return problems;
}

function extremeProblems(extremes: unknown, fields: string[]): string[] {
  if (!Array.isArray(extremes) || extremes.length === 0) return ['extremes is empty'];
  const problems: string[] = [];
  extremes.forEach((e, i) => {
    const x = obj(e);
    if (fields.includes('type') && !['HIGH', 'LOW'].includes(String(x.type))) problems.push(`extremes[${i}].type is ${String(x.type)}`);
    if (fields.includes('timestamp') && !isNum(x.timestamp)) problems.push(`extremes[${i}].timestamp is not a number`);
    if (fields.includes('height') && !isNum(x.height)) problems.push(`extremes[${i}].height is not a number`);
    if (fields.includes('localTime') && !isStr(x.localTime)) problems.push(`extremes[${i}].localTime is missing`);
  });
  return problems;
}

function commonTideProblems(t: Record<string, unknown>): string[] {
  const problems: string[] = [];
  if (!isStr(t.localTime)) problems.push('localTime is missing');
  if (!isNum(t.waterLevel)) problems.push('waterLevel is not a number');
  if (!TIDE_TYPES.includes(String(t.tideType))) problems.push(`tideType is ${String(t.tideType)}, want RISING or FALLING`);
  if (!Number.isInteger(t.timeZoneOffsetSeconds)) problems.push('timeZoneOffsetSeconds is not an integer');
  return problems;
}

/** Checks the response to the firmware's tides query (firmware/src/services/TideService.cpp). */
export function firmwareTidesProblems(body: GraphQLResponse): string[] {
  const env = envelopeProblems(body, 'tides');
  if (env.length) return env;
  const t = obj(body.data!.tides);
  return [...commonTideProblems(t), ...extremeProblems(t.extremes, ['type', 'timestamp', 'height'])];
}

/** Checks the response to the web app's GetTides query (web/src/context/TideContext.tsx). */
export function webTidesProblems(body: GraphQLResponse): string[] {
  const env = envelopeProblems(body, 'tides');
  if (env.length) return env;
  const t = obj(body.data!.tides);
  const problems = [...commonTideProblems(t)];
  if (!isStr(t.nearestStation)) problems.push('nearestStation is missing');
  if (!Array.isArray(t.predictions) || t.predictions.length === 0) {
    problems.push('predictions is empty');
  } else {
    t.predictions.forEach((p, i) => {
      const x = obj(p);
      if (!isNum(x.timestamp) || !isNum(x.height) || !isStr(x.localTime)) problems.push(`predictions[${i}] is malformed`);
    });
  }
  return [...problems, ...extremeProblems(t.extremes, ['type', 'timestamp', 'height', 'localTime'])];
}

/** Checks the response to the web app's GetStations query (web/src/context/StationContext.tsx). */
export function stationsProblems(body: GraphQLResponse): string[] {
  const env = envelopeProblems(body, 'stations');
  if (env.length) return env;
  const list = body.data!.stations;
  if (!Array.isArray(list) || list.length === 0) return ['stations is empty'];
  const problems: string[] = [];
  list.forEach((s, i) => {
    const x = obj(s);
    if (!isStr(x.id) || !isStr(x.name)) problems.push(`stations[${i}] has no id or name`);
    if (!isNum(x.latitude) || !isNum(x.longitude)) problems.push(`stations[${i}] has no coordinates`);
  });
  return problems;
}

/**
 * Known noise: Leaflet cancels in-flight tile requests when the map zooms to
 * fit the stations, so OpenStreetMap tiles can fail with net::ERR_ABORTED.
 */
export function isIgnorableRequestFailure(url: string, errorText: string | undefined): boolean {
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    return false;
  }
  return errorText === 'net::ERR_ABORTED' && /(^|\.)tile\.openstreetmap\.org$/.test(host);
}

/** Formats a Date as the "YYYY-MM-DDTHH:MM:SS" (UTC wall clock) the clients send. */
export function formatQueryTime(d: Date): string {
  return d.toISOString().slice(0, 19);
}
