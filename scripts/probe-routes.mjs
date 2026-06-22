// Inspect stopTimeUpdate granularity for our two routes.
// Usage: KEY_ID=xxx node scripts/probe-routes.mjs
import GtfsRealtimeBindings from "gtfs-realtime-bindings";

const KEY_ID = process.env.KEY_ID;
const URL =
  "https://api.opendata.transport.vic.gov.au/opendata/public-transport/gtfs/realtime/v1/tram/trip-updates";
const OUR_ROUTES = new Set(["aus:vic:vic-03-3:", "aus:vic:vic-03-67:"]);
const OUR_STOP = "19698";

const res = await fetch(URL, { headers: { KeyId: KEY_ID } });
const buf = new Uint8Array(await res.arrayBuffer());
const feed = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(buf);
console.log("feed timestamp:", feed.header.timestamp, "entities:", feed.entity.length);

const ours = feed.entity.filter((e) => OUR_ROUTES.has(e.tripUpdate?.trip?.routeId));
console.log(`\nroute 3/67 trips in feed: ${ours.length}\n`);

// Distribution of stopTimeUpdate counts
const counts = ours.map((e) => e.tripUpdate.stopTimeUpdate?.length || 0);
console.log("stopTimeUpdate count per trip:", JSON.stringify(counts));

// Does our stop appear anywhere across all routes?
let stopAppears = 0;
for (const e of feed.entity)
  for (const stu of e.tripUpdate?.stopTimeUpdate || []) if (stu.stopId === OUR_STOP) stopAppears++;
console.log(`stop ${OUR_STOP} appears in feed: ${stopAppears} time(s)\n`);

// Dump a few of our trips in detail
for (const e of ours.slice(0, 6)) {
  const tu = e.tripUpdate;
  console.log(`trip ${tu.trip.tripId}  route ${tu.trip.routeId}  start ${tu.trip.startTime}`);
  for (const stu of tu.stopTimeUpdate || []) {
    const a = stu.arrival, d = stu.departure;
    console.log(
      `   seq ${String(stu.stopSequence).padStart(3)}  stop ${String(stu.stopId).padEnd(6)}` +
        `  arr.delay=${a?.delay ?? "-"} arr.time=${a?.time ?? "-"}` +
        `  dep.delay=${d?.delay ?? "-"} rel=${stu.scheduleRelationship ?? "-"}`
    );
  }
  console.log();
}
