// For citybound 3/67 trips that call at our stop, find the nearest UPSTREAM stop that
// actually carries real-time data in the feed (the "anchor" our delay propagates from).
// Usage: KEY_ID=xxx node scripts/nearest-data-stop.mjs
import GtfsRealtimeBindings from "gtfs-realtime-bindings";
import { readFileSync } from "node:fs";

const FEED_URL =
  "https://api.opendata.transport.vic.gov.au/opendata/public-transport/gtfs/realtime/v1/tram/trip-updates";

const data = JSON.parse(readFileSync("data/stop-19698.json", "utf8"));
const ourTrips = new Map(data.trips.map((t) => [t.tripId, t]));
const ourStop = data.stop; // { id, name, lat, lon }

// stop_id -> { name, lat, lon } from the static stops table
const stops = new Map();
for (const line of readFileSync("/tmp/tramgtfs/stops.txt", "utf8").split("\n").slice(1)) {
  if (!line.trim()) continue;
  const c = line.split(",").map((x) => x.replace(/^"|"$/g, ""));
  stops.set(c[0], { name: c[1], lat: +c[2], lon: +c[3] });
}

function metres(aLat, aLon, bLat, bLon) {
  const R = 6371000, toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat), dLon = toRad(bLon - aLon);
  const s = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLon / 2) ** 2;
  return Math.round(R * 2 * Math.asin(Math.sqrt(s)));
}

const res = await fetch(FEED_URL, { headers: { KeyId: process.env.KEY_ID } });
const feed = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(new Uint8Array(await res.arrayBuffer()));

const anchors = [];
for (const e of feed.entity) {
  const tu = e.tripUpdate, tid = tu?.trip?.tripId;
  if (!tid || !ourTrips.has(tid)) continue;
  const ourSeq = ourTrips.get(tid).stopSequence; // our stop's sequence on this trip (33)
  const ups = (tu.stopTimeUpdate || [])
    .filter((u) => u.stopSequence != null && u.stopSequence <= ourSeq)
    .sort((a, b) => a.stopSequence - b.stopSequence);
  if (!ups.length) continue;
  const a = ups[ups.length - 1]; // largest seq <= ours = nearest upstream anchor
  const st = stops.get(a.stopId) || {};
  anchors.push({
    route: ourTrips.get(tid).route,
    stopsBefore: ourSeq - a.stopSequence,
    stopId: a.stopId,
    name: st.name,
    metres: st.lat ? metres(ourStop.lat, ourStop.lon, st.lat, st.lon) : null,
    delaySec: a.arrival?.delay ?? a.departure?.delay ?? null,
  });
}

console.log(`our stop: ${ourStop.name} (id ${ourStop.id}, seq 33 citybound)`);
console.log(`active 3/67 trips toward our stop with upstream data: ${anchors.length}\n`);

console.log("Nearest upstream anchor per trip (closest first):");
for (const a of anchors.sort((x, y) => x.stopsBefore - y.stopsBefore)) {
  console.log(
    `  ${String(a.stopsBefore).padStart(2)} stop(s) back  ~${String(a.metres).padStart(5)} m  ` +
      `route ${a.route.padEnd(2)}  ${a.stopId.padEnd(6)} ${a.name}  (delay ${a.delaySec}s)`
  );
}

// Which stops act as the anchor most often, and the single closest right now
const byStop = new Map();
for (const a of anchors) {
  const k = a.stopId;
  if (!byStop.has(k)) byStop.set(k, { ...a, count: 0, minBefore: a.stopsBefore });
  const v = byStop.get(k);
  v.count++;
  v.minBefore = Math.min(v.minBefore, a.stopsBefore);
}
console.log("\nDistinct anchor stops (how often they're the nearest data point):");
for (const v of [...byStop.values()].sort((x, y) => x.metres - y.metres)) {
  console.log(`  ~${String(v.metres).padStart(5)} m  ${v.stopId.padEnd(6)} ${v.name}  ×${v.count}`);
}
