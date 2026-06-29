# Next Tram Board — Inkerman St / St Kilda Rd

A tiny single-purpose web app that shows the **next few citybound trams** (routes **3**
and **67**) departing my closest stop — **Inkerman St / St Kilda Rd (#34)** — using
Victoria's public transport [GTFS Realtime](https://opendata.transport.vic.gov.au/dataset/gtfs-realtime)
feed.

This is a deliberately small first cut: minimal dependencies, a hand-rolled frontend,
and a thin server that does just enough to be useful and to deploy as a mini-subsite on
[heybenjam.in](https://heybenjam.in/).

> **Status:** experiment / v1. The focus is "show me when the next 3 and 67 are coming,"
> not a general-purpose journey planner.

---

## What it shows

A list of upcoming departures, each with:

- the **route** (3 or 67) in its official livery colour,
- the **destination** headsign (always *Melbourne University* here — these are the
  citybound trips),
- **minutes until departure** (the big number),
- whether the time is **live** (matched to the realtime feed) or **scheduled** (timetable
  only), plus the predicted clock time and any delay.

The page auto-refreshes every 20 seconds.

---

## How it works

```
 Browser (public/index.html)
    │  GET /api/departures   (every 20s)
    ▼
 server.js  (node:http, no framework)
    │  ├─ loads data/stop-19698.json   ← static timetable for our stop (built offline)
    │  └─ fetches the live Trip Updates feed  (KeyId header, server-side)
    ▼
 Transport Victoria OpenData — GTFS Realtime "trip-updates" (Protocol Buffers)
```

### Why a server proxy and not a pure client-side page?

The original idea was a single static HTML page fetching the feed directly in the browser.
Two things rule that out:

1. **CORS.** The OpenData API returns `access-control-allow-origin: null`, so a browser
   `fetch()` from `heybenjam.in` is blocked outright.
2. **Key exposure.** The API key (`KeyId` header) would be visible in page source.

A ~60-line `node:http` server solves both: it keeps the key server-side, fetches and
decodes the Protocol Buffer feed, and serves the frontend clean JSON. It also caches the
feed for 15s so we don't hit the upstream API once per browser refresh.

---

## The data

Two separate data sources are combined.

### 1. Static schedule (GTFS Schedule)

Downloaded from [gtfs-schedule](https://opendata.transport.vic.gov.au/dataset/gtfs-schedule).
The Victorian feed is split by mode into numbered folders; **folder `3` is Metro Tram**.
Inside is `google_transit.zip` with the standard GTFS tables (`stops.txt`, `routes.txt`,
`trips.txt`, `stop_times.txt`, `calendar.txt`, …).

`stop_times.txt` alone is ~320 MB, so we **don't ship it**. The `scripts/build-data.mjs`
script distils just what we need into a small `data/stop-19698.json`:

- every trip that calls at **stop `19698`** (our stop, citybound),
- on routes **3** (`aus:vic:vic-03-3:`) and **67** (`aus:vic:vic-03-67:`),
- with each trip's scheduled time, `stop_sequence` at our stop, headsign, and `service_id`,
- plus the `calendar.txt` service patterns (which weekdays each `service_id` runs).

### 2. Live predictions (GTFS Realtime — Trip Updates)

Endpoint:

```
https://api.opendata.transport.vic.gov.au/opendata/public-transport/gtfs/realtime/v1/tram/trip-updates
```

(Header: `KeyId: <your key>`. Note the **`/trip-updates`** suffix — the base `/tram` path
404s. The feed is also available as `/vehicle-positions` and `/service-alerts`, unused here.)

The feed is a Protocol Buffer `FeedMessage`, decoded with
[`gtfs-realtime-bindings`](https://www.npmjs.com/package/gtfs-realtime-bindings) (our only
runtime dependency). Each active trip carries a **sparse** set of `stopTimeUpdate`s
(typically 1–4), each giving a **delay in seconds** at some timepoint along the route.

### How the two are combined — delay propagation

**Our stop is never listed directly in the realtime feed** (it isn't a published
timepoint). So we can't just read a predicted time off the feed. Instead, per the GTFS
Realtime spec, a delay *propagates* forward from the most recent upstream timepoint:

```
predicted_departure(stop 19698)  =  scheduled_departure(stop 19698)  +  delay
```

where `delay` is taken from the trip's `stopTimeUpdate` with the **greatest
`stop_sequence` that is ≤ our stop's sequence** (33). If a trip has no realtime entry at
all, we fall back to the pure schedule and mark the row **scheduled** rather than **live**.

The server then filters to future departures, sorts by predicted time, and returns the
next five.

### Confidence — how fresh is the reading?

A propagated delay is only as trustworthy as how recently it was measured. So each
departure also carries:

- **`anchorStopsBack`** — how many stops back the real reading is (our stop's sequence
  minus the anchor's). `null` when we only had data from *ahead* of our stop (the weak
  fallback case).
- **`confidence`** — a coarse label derived from it: `high` (≤3 stops back), `medium`
  (≤10), `low` (further back, or the ahead-only fallback), and `scheduled` when there is no
  live data at all.

The frontend uses this to colour the status dot (green / amber / red / grey) and to **dim
low-confidence rows**, so a tram whose last reading was 2 stops away reads as more solid
than one last seen 20 stops back at its terminus.

---

## Running it locally

**Prerequisites:** Node 22+ (uses built-in `fetch`), and an OpenData API key.

```bash
# 1. install the one dependency
npm install

# 2. provide your API key (gitignored)
cp .env.example .env
#   then edit .env and set KEY_ID=...

# 3. build the static timetable extract  (REQUIRED — see note below)
#    expects the downloaded schedule at gtfs/3/google_transit.zip
npm run build:data

# 4. run
npm start            # → http://localhost:3000
```

> **Why step 3 is required:** both the raw GTFS download (`gtfs/`, `gtfs.zip`) **and** the
> generated `data/stop-19698.json` are gitignored, so a fresh checkout has no timetable.
> The server reads `data/stop-19698.json` at startup and won't boot without it. Re-run
> `npm run build:data` whenever you refresh the static schedule (see pitfalls below).

### Configuration

| Env var  | Purpose                                                  |
| -------- | -------------------------------------------------------- |
| `KEY_ID` | OpenData GTFS Realtime API key (sent as `KeyId` header). |
| `PORT`   | Server port (defaults to 3000; Railway sets this).       |

For deployment (Railway), set `KEY_ID` as an environment variable rather than committing
a `.env` — that keeps the key out of git entirely.

---

## Project structure

```
server.js                 node:http server: static files + /api/departures
lib/feed.mjs              fetch + decode feed, delay propagation, build departures
lib/time.mjs              Melbourne tz + GTFS service-day math (Intl only, no deps)
data/stop-19698.json      built static timetable (gitignored; via build:data)
public/index.html         hand-rolled frontend (vanilla JS/CSS)
scripts/build-data.mjs    distil the static GTFS into data/stop-19698.json
scripts/probe*.mjs        one-off feed exploration scripts (dev only)
scripts/find-path.mjs     discovers the correct realtime feed path
```

---

## Data accuracy — pitfalls & caveats

The board is "best effort." Some ways the numbers can be **wrong or misleading**, roughly
in order of how often they bite:

### Scheduled vs live

- **Scheduled rows have no realtime backing.** If a trip isn't in the Trip Updates feed
  (not yet tracking, or just outside the feed's horizon), we show the **timetabled** time
  and label it *scheduled*. It can be early, late, or — see below — not actually running.
- **A "scheduled" tram might be cancelled.** We do **not** currently read the trip-level
  `schedule_relationship` (e.g. `CANCELED`) or stop-level `SKIPPED` / `NO_DATA` flags. A
  cancelled service can still appear as an upcoming *scheduled* departure. *(Future fix:
  honour `schedule_relationship`.)*

### Delay propagation is an estimate

- Our stop is never in the feed, so every **live** time is the schedule plus a delay
  *measured somewhere upstream*. If a tram speeds up or bunches/slows between that
  timepoint and our stop, the real arrival drifts from the estimate.
- When a trip's only updates are **ahead of** our stop, we fall back to a best-effort
  "nearest update ahead" delay, which is weaker than a true upstream reading.
- A delay of exactly **0** is shown as *live / on time* — which is usually right, but the
  feed occasionally emits 0 as a placeholder.

### Static schedule staleness

- The timetable changes periodically (and around major service changes). If
  `data/stop-19698.json` is stale, scheduled times — and even *which trips exist* — can be
  wrong. Refresh with `npm run build:data` and redeploy.
- **Public holidays are not handled.** Holiday timetables are expressed via GTFS
  `calendar_dates.txt` exceptions. In the snapshot we built from, that file was *empty*, so
  the build script only reads `calendar.txt` (regular weekly patterns). On a public holiday
  the board may show the wrong day's services. *(Future fix: process `calendar_dates.txt`.)*

### Time, timezone & the midnight boundary

- All times are computed in **Australia/Melbourne** via the built-in `Intl` API. GTFS
  times after midnight are encoded as `24:00:00`+ on the *previous* service day; we handle
  this by evaluating both yesterday's and today's service dates. Edge cases right around
  midnight, or during the twice-yearly **DST transition** hour, can be off.
- ETAs depend on the **server clock** and the feed's own timestamp. Clock skew or a stale
  cache (we cache the feed up to 15s; upstream refreshes ~20s) means a shown time can be
  ~30s behind reality.

### Structural assumptions

- **Stop and route IDs are hardcoded.** Stop `19698` was verified as the *citybound*
  platform (it carries exactly the `direction_id=0` "Melbourne University" trips); routes
  3 and 67 are the only routes serving it. If a future GTFS release renumbers stops/routes,
  these assumptions break and must be re-verified. *(Aside: the "#1034" in the original
  project note didn't match any GTFS stop ID — the real GTFS id is `19698`, public stop
  #34.)*
- **Feed availability.** If the upstream API errors or rate-limits, `/api/departures`
  returns a 502 and the page shows an offline state; it does not currently fall back to a
  pure-schedule view.

---

## Possible next steps

- Honour `schedule_relationship` (cancellations / skipped stops) so cancelled trams drop off.
- Process `calendar_dates.txt` for public-holiday timetables.
- Fall back to a schedule-only view when the realtime feed is unavailable.
- Show service alerts (the `/service-alerts` feed) for disruptions.
