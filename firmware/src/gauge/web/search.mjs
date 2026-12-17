// Station search for the settings page. Kept apart from the page so that
// `node --test` can check it without a browser.

export function stationLabel(station) {
  const place = station.state ? `${station.name}, ${station.state}` : station.name;
  return `${place} · ${station.id}`;
}

// Every typed word must appear in the name, state or ID, ignoring case.
// `total` counts all matches; `matches` holds only the first `limit`.
export function matchStations(stations, query, limit = 30) {
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return { matches: [], total: 0 };
  const matches = [];
  let total = 0;
  for (const s of stations) {
    const text = `${s.name} ${s.state || ''} ${s.id}`.toLowerCase();
    if (!words.every((w) => text.includes(w))) continue;
    total++;
    if (matches.length < limit) matches.push(s);
  }
  return { matches, total };
}
