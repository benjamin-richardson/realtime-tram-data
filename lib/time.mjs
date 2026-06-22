// Melbourne timezone + GTFS service-day helpers, using only the built-in Intl API.
// GTFS schedule times are relative to the service day's noon-minus-12h and may exceed
// 24:00:00 (e.g. "25:30:00" = 01:30 the next calendar day).
const TZ = "Australia/Melbourne";

const fmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false, weekday: "long",
});

function parts(epochMs) {
  const o = {};
  for (const p of fmt.formatToParts(new Date(epochMs))) o[p.type] = p.value;
  if (o.hour === "24") o.hour = "00"; // some engines emit 24 at midnight
  return o;
}

// Offset (local - UTC) in minutes at a given instant.
function offsetMinutes(epochMs) {
  const p = parts(epochMs);
  const asUTC = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((asUTC - epochMs) / 60000);
}

// A wall-clock Melbourne time -> epoch seconds (DST-correct via one refinement pass).
export function melbourneEpoch(y, mo, d, h, mi, s) {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  const off1 = offsetMinutes(guess);
  let epoch = guess - off1 * 60000;
  const off2 = offsetMinutes(epoch);
  if (off2 !== off1) epoch = guess - off2 * 60000;
  return Math.floor(epoch / 1000);
}

// "YYYYMMDD" + "HH:MM:SS" (H may be >=24) -> epoch seconds in Melbourne.
export function gtfsTimeToEpoch(yyyymmdd, hms) {
  const y = +yyyymmdd.slice(0, 4), mo = +yyyymmdd.slice(4, 6), d = +yyyymmdd.slice(6, 8);
  let [h, mi, s] = hms.split(":").map(Number);
  const dayOffset = Math.floor(h / 24);
  h %= 24;
  if (dayOffset) {
    const nd = new Date(Date.UTC(y, mo - 1, d) + dayOffset * 86400000);
    return melbourneEpoch(nd.getUTCFullYear(), nd.getUTCMonth() + 1, nd.getUTCDate(), h, mi, s);
  }
  return melbourneEpoch(y, mo, d, h, mi, s);
}

// Melbourne calendar date + weekday for an instant.
export function melbourneDateInfo(epochMs) {
  const p = parts(epochMs);
  return { yyyymmdd: `${p.year}${p.month}${p.day}`, weekday: p.weekday.toLowerCase() };
}

export function addDays(yyyymmdd, n) {
  const y = +yyyymmdd.slice(0, 4), mo = +yyyymmdd.slice(4, 6), d = +yyyymmdd.slice(6, 8);
  const t = new Date(Date.UTC(y, mo - 1, d) + n * 86400000);
  const mm = String(t.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(t.getUTCDate()).padStart(2, "0");
  return `${t.getUTCFullYear()}${mm}${dd}`;
}
