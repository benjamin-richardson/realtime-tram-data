// Discover the correct realtime feed path(s). Usage: KEY_ID=xxx node scripts/find-path.mjs
const KEY_ID = process.env.KEY_ID;
const ROOT = "https://api.opendata.transport.vic.gov.au/opendata/public-transport/gtfs/realtime";

const candidates = [
  "/v1/tram",
  "/v1/tram/tripupdates",
  "/v1/tram/trip-updates",
  "/v1/tram/vehicleposition",
  "/v1/tram/vehicle-positions",
  "/v1/tram/servicealert",
  "/v1/tram/service-alerts",
  "/v1/metrotram/tripupdates",
  "/v2/tram/tripupdates",
];

for (const path of candidates) {
  try {
    const res = await fetch(ROOT + path, { headers: { KeyId: KEY_ID } });
    const ct = res.headers.get("content-type") || "";
    let note = "";
    if (ct.includes("octet-stream") || ct.includes("protobuf")) {
      const len = (await res.arrayBuffer()).byteLength;
      note = `protobuf ${len} bytes`;
    } else {
      note = (await res.text()).replace(/\s+/g, " ").slice(0, 80);
    }
    console.log(String(res.status).padEnd(4), path.padEnd(32), ct.padEnd(26), note);
  } catch (err) {
    console.log("ERR ", path.padEnd(32), err.message);
  }
}
