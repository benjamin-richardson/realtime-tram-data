// Worked examples: for each departure currently on the board, show how its predicted
// time at our stop is derived from the static schedule + the realtime stream.
// Usage: KEY_ID=xxx node scripts/explain-calc.mjs
import { readFileSync } from "node:fs";
import { fetchFeed, computeDepartures } from "../lib/feed.mjs";

const staticData = JSON.parse(readFileSync("data/stop-19698.json", "utf8"));
const tripMeta = new Map(staticData.trips.map((t) => [t.tripId, t]));

// stop_id -> name (to label the raw feed updates)
const stopName = new Map();
for (const line of readFileSync("/tmp/tramgtfs/stops.txt", "utf8").split("\n").slice(1)) {
  if (!line.trim()) continue;
  const c = line.split(",").map((x) => x.replace(/^"|"$/g, ""));
  stopName.set(c[0], c[1]);
}

const clock = new Intl.DateTimeFormat("en-AU", {
  timeZone: "Australia/Melbourne", hour: "numeric", minute: "2-digit", second: "2-digit", hour12: true,
});
const hhmm = (epochSec) => clock.format(new Date(epochSec * 1000));
const delayOf = (u) => u?.arrival?.delay ?? u?.departure?.delay ?? null;

const now = Date.now();
const feed = await fetchFeed(process.env.KEY_ID);

// Raw realtime updates, indexed by trip
const rt = new Map();
for (const e of feed.entity) if (e.tripUpdate?.trip?.tripId) rt.set(e.tripUpdate.trip.tripId, e.tripUpdate);

// The exact list the board would show right now
const board = computeDepartures(staticData, feed, { now, limit: 4 });

console.log("=".repeat(74));
console.log(`NOW: ${hhmm(Math.floor(now / 1000))}   feed published: ${hhmm(board.feedTimestamp)}`);
console.log(`OUR STOP: ${staticData.stop.name}  (id ${staticData.stop.id})`);
console.log("=".repeat(74));

board.departures.forEach((d, i) => {
  const meta = tripMeta.get(d.tripId);
  const ourSeq = meta.stopSequence;
  console.log(`\n[${i + 1}] Route ${d.route} -> ${d.headsign}     trip ${d.tripId}`);

  // 1. STATIC
  console.log(`  1. STATIC SCHEDULE (from stop-19698.json)`);
  console.log(`       our stop is sequence ${ourSeq} on this trip`);
  console.log(`       scheduled departure here: ${meta.schedDep}  ->  ${hhmm(d.scheduled)}`);

  // 2. RAW STREAM
  const tu = rt.get(d.tripId);
  if (!tu) {
    console.log(`  2. REALTIME STREAM: trip not in feed  ->  no live data`);
    console.log(`  3. RESULT: fall back to schedule  ->  ${hhmm(d.predicted)}  (SCHEDULED, ETA ${d.etaMinutes}m)`);
    return;
  }
  const ups = (tu.stopTimeUpdate || []).filter((u) => u.stopSequence != null)
    .sort((a, b) => a.stopSequence - b.stopSequence);
  console.log(`  2. REALTIME STREAM: ${ups.length} stop update(s) for this trip (sorted by sequence)`);
  for (const u of ups) {
    const rel = u.stopSequence <= ourSeq ? "upstream/at us" : "downstream (ignored)";
    const t = u.arrival?.time ?? u.departure?.time;
    console.log(
      `       seq ${String(u.stopSequence).padStart(3)}  ${String(u.stopId).padEnd(6)} ` +
        `${(stopName.get(u.stopId) || "?").padEnd(34)} delay ${String(delayOf(u) ?? "-").padStart(5)}s` +
        `${t ? "  (" + hhmm(Number(t)) + ")" : ""}  ${rel}`
    );
  }

  // 3. PROPAGATION
  const atOrBefore = ups.filter((u) => u.stopSequence <= ourSeq);
  let anchor, mode;
  if (atOrBefore.length) { anchor = atOrBefore[atOrBefore.length - 1]; mode = "nearest upstream (largest seq <= ours)"; }
  else { anchor = ups.find((u) => u.stopSequence > ourSeq); mode = "FALLBACK: nearest ahead (no upstream data)"; }
  const delay = delayOf(anchor);
  console.log(`  3. PROPAGATION RULE (GTFS-RT): apply the delay from the ${mode}`);
  console.log(`       chosen anchor: seq ${anchor.stopSequence} ${stopName.get(anchor.stopId) || "?"}  ->  delay ${delay}s (${(delay / 60).toFixed(1)} min)`);

  // 4. CALCULATION
  const sign = delay >= 0 ? "+" : "-";
  console.log(`  4. CALCULATION`);
  console.log(`       predicted = scheduled ${sign} delay = ${hhmm(d.scheduled)} ${sign} ${Math.abs(delay)}s = ${hhmm(d.predicted)}`);
  console.log(`       ETA = predicted - now = ${d.etaMinutes} min`);
  console.log(`  -> BOARD SHOWS: ${d.route}  ${d.etaMinutes <= 0 ? "now" : d.etaMinutes + " min"}  (${hhmm(d.predicted)}, ${d.live ? "LIVE" : "scheduled"})`);
});
console.log();
