// One-off probe: fetch + decode the live tram realtime feed and report its shape.
// Usage: KEY_ID=xxxxxxxx node scripts/probe.mjs
import GtfsRealtimeBindings from "gtfs-realtime-bindings";

const KEY_ID = process.env.KEY_ID;
const BASE_URL =
  "https://api.opendata.transport.vic.gov.au/opendata/public-transport/gtfs/realtime/v1/tram/trip-updates";

const OUR_STOP = "19698"; // Inkerman St / St Kilda Rd, citybound
const OUR_ROUTES = new Set(["aus:vic:vic-03-3:", "aus:vic:vic-03-67:"]);

if (!KEY_ID) {
  console.error("Missing KEY_ID env var");
  process.exit(1);
}

const res = await fetch(BASE_URL, { headers: { KeyId: KEY_ID } });
console.log("HTTP", res.status, res.statusText);
console.log("content-type:", res.headers.get("content-type"));
console.log("access-control-allow-origin:", res.headers.get("access-control-allow-origin"));

if (!res.ok) {
  console.error("Body:", (await res.text()).slice(0, 500));
  process.exit(1);
}

const buf = new Uint8Array(await res.arrayBuffer());
console.log("bytes:", buf.length);

const feed = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(buf);
console.log("\nheader:", JSON.stringify(feed.header));
console.log("entity count:", feed.entity.length);

// What kinds of entities are in this feed?
const kinds = {};
for (const e of feed.entity) {
  for (const k of ["tripUpdate", "vehicle", "alert"]) if (e[k]) kinds[k] = (kinds[k] || 0) + 1;
}
console.log("entity kinds:", kinds);

// First tripUpdate, raw shape
const firstTU = feed.entity.find((e) => e.tripUpdate);
if (firstTU) {
  console.log("\n--- sample tripUpdate (trimmed) ---");
  const tu = firstTU.tripUpdate;
  console.log("trip:", JSON.stringify(tu.trip));
  console.log("stopTimeUpdate[0]:", JSON.stringify(tu.stopTimeUpdate?.[0]));
  console.log("# stopTimeUpdates:", tu.stopTimeUpdate?.length);
}

// Does our stop appear? Which trips reference it?
let hits = 0;
const sampleTripIds = [];
for (const e of feed.entity) {
  const tu = e.tripUpdate;
  if (!tu?.stopTimeUpdate) continue;
  for (const stu of tu.stopTimeUpdate) {
    if (stu.stopId === OUR_STOP) {
      hits++;
      if (sampleTripIds.length < 8) {
        sampleTripIds.push({
          tripId: tu.trip?.tripId,
          routeId: tu.trip?.routeId,
          arrival: stu.arrival?.time,
          departure: stu.departure?.time,
        });
      }
    }
  }
}
console.log(`\nstop ${OUR_STOP} referenced in ${hits} stopTimeUpdate(s)`);
console.log("samples:", JSON.stringify(sampleTripIds, null, 2));

// Do trip routeIds match our static route ids?
const routeIds = new Set();
for (const e of feed.entity) if (e.tripUpdate?.trip?.routeId) routeIds.add(e.tripUpdate.trip.routeId);
console.log("\ndistinct routeIds in feed (first 10):", [...routeIds].slice(0, 10));
console.log("our routes present:", [...OUR_ROUTES].filter((r) => routeIds.has(r)));
