// Build the static timetable extract for our stop (citybound 3 & 67 at Inkerman St / St Kilda Rd).
// The full GTFS schedule is huge; we distil it to one small JSON the server loads at startup.
//
// Usage: node scripts/build-data.mjs <unzipped-gtfs-dir>   (default: /tmp/tramgtfs)
// Produces: data/stop-19698.json
import { createReadStream } from "node:fs";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { createInterface } from "node:readline";

const SRC = process.argv[2] || "/tmp/tramgtfs";
const STOP_ID = "19698"; // Inkerman St / St Kilda Rd, citybound (towards Melbourne University)
const ROUTES = { "aus:vic:vic-03-3:": "3", "aus:vic:vic-03-67:": "67" };

// Tiny CSV line splitter — handles the simple quoted fields in this GTFS feed.
const cells = (line) => line.split(",").map((c) => c.replace(/^"|"$/g, ""));

async function* lines(file) {
  const rl = createInterface({ input: createReadStream(`${SRC}/${file}`), crlfDelay: Infinity });
  let header;
  for await (const raw of rl) {
    const line = raw.replace(/^﻿/, "");
    if (!header) { header = cells(line); continue; }
    const v = cells(line);
    yield Object.fromEntries(header.map((h, i) => [h, v[i]]));
  }
}

// 1. stop_times: every trip that calls at our stop (stream-filtered — file is ~320MB)
console.error("scanning stop_times for stop", STOP_ID, "...");
const callsAtStop = new Map(); // tripId -> { stopSequence, schedArr, schedDep }
{
  const rl = createInterface({
    input: createReadStream(`${SRC}/stop_times.txt`),
    crlfDelay: Infinity,
  });
  let header;
  for await (const raw of rl) {
    const line = raw.replace(/^﻿/, "");
    if (!header) { header = cells(line); continue; }
    if (!line.includes(`"${STOP_ID}"`)) continue; // fast reject
    const r = Object.fromEntries(header.map((h, i) => [h, cells(line)[i]]));
    if (r.stop_id !== STOP_ID) continue;
    callsAtStop.set(r.trip_id, {
      stopSequence: Number(r.stop_sequence),
      schedArr: r.arrival_time,
      schedDep: r.departure_time,
    });
  }
}
console.error("trips calling at stop:", callsAtStop.size);

// 2. trips: keep only our routes; capture service_id, headsign, direction
const trips = [];
for await (const t of lines("trips.txt")) {
  if (!callsAtStop.has(t.trip_id)) continue;
  if (!ROUTES[t.route_id]) continue;
  trips.push({
    tripId: t.trip_id,
    route: ROUTES[t.route_id],
    routeId: t.route_id,
    headsign: t.trip_headsign,
    directionId: t.direction_id,
    serviceId: t.service_id,
    ...callsAtStop.get(t.trip_id),
  });
}
console.error("trips on routes 3/67 at stop:", trips.length);

// 3. calendar: service_id -> weekday flags + date window (so the server knows "runs today")
const services = {};
for await (const c of lines("calendar.txt")) {
  services[c.service_id] = {
    monday: +c.monday, tuesday: +c.tuesday, wednesday: +c.wednesday, thursday: +c.thursday,
    friday: +c.friday, saturday: +c.saturday, sunday: +c.sunday,
    start: c.start_date, end: c.end_date,
  };
}

// 4. stop metadata from stops.txt
let stop = { id: STOP_ID };
for await (const s of lines("stops.txt")) {
  if (s.stop_id === STOP_ID) { stop = { id: STOP_ID, name: s.stop_name, lat: +s.stop_lat, lon: +s.stop_lon }; break; }
}

const out = {
  stop,
  routes: ROUTES,
  builtFrom: "gtfs metro tram (folder 3)",
  serviceCount: Object.keys(services).length,
  tripCount: trips.length,
  services,
  trips: trips.sort((a, b) => a.schedDep.localeCompare(b.schedDep)),
};

await mkdir("data", { recursive: true });
await writeFile("data/stop-19698.json", JSON.stringify(out, null, 2));
console.error(`\nwrote data/stop-19698.json — ${trips.length} trips, ${out.serviceCount} services`);
console.error("stop:", JSON.stringify(stop));
console.error("sample trips:", JSON.stringify(trips.slice(0, 3), null, 2));
