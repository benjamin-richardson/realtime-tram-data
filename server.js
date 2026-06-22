// Minimal zero-framework server: serves the static frontend and a /api/departures
// endpoint that proxies + decodes the realtime feed (keeping KeyId server-side).
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchFeed, computeDepartures } from "./lib/feed.mjs";

const ROOT = fileURLToPath(new URL(".", import.meta.url));

// Tiny .env loader (avoids a dotenv dependency).
if (existsSync(join(ROOT, ".env"))) {
  for (const line of readFileSync(join(ROOT, ".env"), "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const KEY_ID = process.env.KEY_ID;
const PORT = process.env.PORT || 3000;
const STATIC_DATA = JSON.parse(readFileSync(join(ROOT, "data", "stop-19698.json"), "utf8"));

// Cache the feed briefly — the upstream updates roughly every ~20s and we don't want
// to hit the API once per browser refresh.
let cache = { at: 0, payload: null };
const CACHE_MS = 15000;

async function getDepartures() {
  const now = Date.now();
  if (cache.payload && now - cache.at < CACHE_MS) return cache.payload;
  const feed = await fetchFeed(KEY_ID);
  const payload = computeDepartures(STATIC_DATA, feed, { now, limit: 5 });
  cache = { at: now, payload };
  return payload;
}

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml" };

async function serveStatic(res, urlPath) {
  const rel = normalize(urlPath === "/" ? "/index.html" : urlPath).replace(/^(\.\.[/\\])+/, "");
  const file = join(ROOT, "public", rel);
  try {
    const body = await readFile(file);
    res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("Not found");
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname === "/api/departures") {
    try {
      const payload = await getDepartures();
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(payload));
    } catch (err) {
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: String(err.message || err) }));
    }
    return;
  }
  serveStatic(res, url.pathname);
});

if (!KEY_ID) console.warn("⚠  KEY_ID not set — /api/departures will fail until it is.");
server.listen(PORT, () => console.log(`tram board on http://localhost:${PORT}`));
