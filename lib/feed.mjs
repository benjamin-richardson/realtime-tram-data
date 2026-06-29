// Fetch the live Trip Updates feed and compute the next departures at our stop by
// combining the static schedule with the realtime delay that propagates from the
// nearest upstream timepoint.
import GtfsRealtimeBindings from "gtfs-realtime-bindings";
import { gtfsTimeToEpoch, melbourneDateInfo, addDays } from "./time.mjs";

const FEED_URL =
  "https://api.opendata.transport.vic.gov.au/opendata/public-transport/gtfs/realtime/v1/tram/trip-updates";

// Resolve the realtime delay for `targetSeq` (our stop on this trip). Returns the delay
// (seconds), the sequence of the stop the delay was read from (the "anchor"), and whether
// we had to fall back to a stop ahead of us. The anchor that is at or before our stop is
// the most recent real reading; the further back it is, the less certain the prediction.
function resolveDelay(tripUpdate, targetSeq) {
  const ups = (tripUpdate.stopTimeUpdate || [])
    .filter((u) => u.stopSequence != null)
    .sort((a, b) => a.stopSequence - b.stopSequence);
  if (!ups.length) return null;
  const delayOf = (u) => u.arrival?.delay ?? u.departure?.delay ?? null;
  let chosen = null;
  for (const u of ups) if (u.stopSequence <= targetSeq) chosen = u; // largest seq <= ours
  let fallbackAhead = false;
  if (!chosen) { chosen = ups.find((u) => u.stopSequence > targetSeq); fallbackAhead = true; }
  if (!chosen) return null;
  const delay = delayOf(chosen);
  if (delay == null) return null;
  return { delay, anchorSeq: chosen.stopSequence, fallbackAhead };
}

// Map "stops since the last real reading" to a coarse confidence label.
function confidenceFor(live, anchorStopsBack) {
  if (!live) return "scheduled";
  if (anchorStopsBack == null) return "low"; // only had data from ahead of us
  if (anchorStopsBack <= 3) return "high";
  if (anchorStopsBack <= 10) return "medium";
  return "low";
}

export async function fetchFeed(keyId) {
  const res = await fetch(FEED_URL, { headers: { KeyId: keyId } });
  if (!res.ok) {
    throw new Error(`feed ${res.status} ${res.statusText}: ${(await res.text()).slice(0, 200)}`);
  }
  const buf = new Uint8Array(await res.arrayBuffer());
  return GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(buf);
}

export function computeDepartures(staticData, feed, { now = Date.now(), limit = 4, windowMinutes = 120 } = {}) {
  const nowSec = Math.floor(now / 1000);

  // Index realtime trip updates by tripId.
  const rt = new Map();
  for (const e of feed.entity) {
    const tid = e.tripUpdate?.trip?.tripId;
    if (tid) rt.set(tid, e.tripUpdate);
  }

  const today = melbourneDateInfo(now);
  const serviceDates = [addDays(today.yyyymmdd, -1), today.yyyymmdd]; // yesterday covers 24:00+ spillover
  const byTrip = new Map(); // tripId -> best (soonest future) departure

  for (const serviceDate of serviceDates) {
    const di = melbourneDateInfo(gtfsTimeToEpoch(serviceDate, "12:00:00") * 1000);
    const weekday = di.weekday;
    for (const trip of staticData.trips) {
      const svc = staticData.services[trip.serviceId];
      if (!svc || !svc[weekday]) continue;
      if (serviceDate < svc.start || serviceDate > svc.end) continue;

      const schedEpoch = gtfsTimeToEpoch(serviceDate, trip.schedDep);
      if (schedEpoch < nowSec - 600 || schedEpoch > nowSec + windowMinutes * 60 + 1800) continue;

      const tu = rt.get(trip.tripId);
      const resolved = tu ? resolveDelay(tu, trip.stopSequence) : null;
      const live = resolved != null;
      const delay = live ? resolved.delay : null;
      const predicted = schedEpoch + (live ? delay : 0);
      if (predicted < nowSec - 30) continue; // already departed

      // How many stops back the realtime reading is — our stop's sequence minus the
      // anchor's. null when we only had data from ahead of us (the weak fallback case).
      const anchorStopsBack =
        live && !resolved.fallbackAhead ? trip.stopSequence - resolved.anchorSeq : null;

      const dep = {
        route: trip.route,
        headsign: trip.headsign,
        tripId: trip.tripId,
        scheduled: schedEpoch,
        predicted,
        delaySeconds: live ? delay : null,
        live,
        anchorStopsBack,
        confidence: confidenceFor(live, anchorStopsBack),
        etaMinutes: Math.round((predicted - nowSec) / 60),
      };
      const prev = byTrip.get(trip.tripId);
      if (!prev || dep.predicted < prev.predicted) byTrip.set(trip.tripId, dep);
    }
  }

  const departures = [...byTrip.values()].sort((a, b) => a.predicted - b.predicted).slice(0, limit);
  return {
    stop: staticData.stop,
    generatedAt: nowSec,
    feedTimestamp: Number(feed.header?.timestamp) || null,
    departures,
  };
}
