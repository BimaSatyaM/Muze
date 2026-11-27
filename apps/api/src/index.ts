import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import {
  getAlbumDetail,
  getArtistDetail,
  resolveAudioStream,
  searchCatalog,
  type StreamSource,
} from "./innertube.ts";
import { fetchLyrics } from "./lyrics.ts";

const app = new Hono();

app.use(
  "/api/*",
  cors({
    origin: ["http://localhost:5173", "http://127.0.0.1:5173"],
    allowMethods: ["GET", "OPTIONS"],
    allowHeaders: ["X-Spicy-Lyrics-Key"],
  }),
);

// Short in-memory cache so Range seek requests reuse the resolved YouTube URL
const streamCache = new Map<string, { source: StreamSource; expiresAt: number }>();
const STREAM_TTL_MS = 10 * 60 * 1000;

async function getCachedStream(videoId: string, forceRefresh = false): Promise<StreamSource> {
  const now = Date.now();
  if (!forceRefresh) {
    const cached = streamCache.get(videoId);
    if (cached && cached.expiresAt > now) {
      return cached.source;
    }
  }
  const source = await resolveAudioStream(videoId);
  streamCache.set(videoId, { source, expiresAt: now + STREAM_TTL_MS });
  return source;
}

app.get("/api/health", (c) => c.json({ ok: true }));

app.get("/api/search", async (c) => {
  const q = c.req.query("q")?.trim();
  if (!q) {
    return c.json({ error: "Missing search query" }, 400);
  }
  try {
    const results = await searchCatalog(q);
    return c.json(results);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Search failed";
    return c.json({ error: message }, 502);
  }
});

app.get("/api/albums/:id", async (c) => {
  const id = c.req.param("id");
  if (!/^[\w-]{6,64}$/.test(id)) {
    return c.json({ error: "Invalid album id" }, 400);
  }
  try {
    const album = await getAlbumDetail(id);
    if (!album) {
      return c.json({ error: "Album not found" }, 404);
    }
    return c.json({ album });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load album";
    return c.json({ error: message }, 502);
  }
});

app.get("/api/artists/:id", async (c) => {
  const id = c.req.param("id");
  if (!/^[\w-]{6,64}$/.test(id)) {
    return c.json({ error: "Invalid artist id" }, 400);
  }
  try {
    const artist = await getArtistDetail(id);
    if (!artist) {
      return c.json({ error: "Artist not found" }, 404);
    }
    return c.json({ artist });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load artist";
    return c.json({ error: message }, 502);
  }
});

app.get("/api/tracks/:id/stream", async (c) => {
  const videoId = c.req.param("id");
  if (!/^[\w-]{6,20}$/.test(videoId)) {
    return c.json({ error: "Invalid track id" }, 400);
  }

  try {
    const range = c.req.header("range");
    const upstreamHeaders: Record<string, string> = {};
    if (range) upstreamHeaders["Range"] = range;

    let source = await getCachedStream(videoId);
    let upstream = await fetch(source.url, { headers: upstreamHeaders });

    // Stale or throttled cached URL: evict and re-resolve once before failing
    if (upstream.status === 403 || upstream.status === 410) {
      streamCache.delete(videoId);
      source = await getCachedStream(videoId, true);
      upstream = await fetch(source.url, { headers: upstreamHeaders });
    }

    if (!upstream.ok && upstream.status !== 206) {
      streamCache.delete(videoId);
      return c.json({ error: `Upstream returned ${upstream.status}` }, 502);
    }

    const headers = new Headers();
    headers.set("Content-Type", upstream.headers.get("content-type") ?? source.mimeType);
    headers.set("Accept-Ranges", "bytes");
    const contentLength = upstream.headers.get("content-length");
    if (contentLength) headers.set("Content-Length", contentLength);
    const contentRange = upstream.headers.get("content-range");
    if (contentRange) headers.set("Content-Range", contentRange);

    return new Response(upstream.body, {
      status: upstream.status,
      headers,
    });
  } catch (err) {
    streamCache.delete(videoId);
    const message = err instanceof Error ? err.message : "Stream failed";
    return c.json({ error: message }, 502);
  }
});

app.get("/api/lyrics", async (c) => {
  const title = c.req.query("title")?.trim();
  const artist = c.req.query("artist")?.trim();
  if (!title || !artist) {
    return c.json({ error: "Missing title or artist" }, 400);
  }
  const videoId = c.req.query("videoId")?.trim();
  const durationRaw = c.req.query("duration");
  const durationSec = durationRaw ? Number(durationRaw) : undefined;
  const spicyKey = c.req.header("x-spicy-lyrics-key")?.trim();

  const lyrics = await fetchLyrics({ videoId, title, artist, durationSec }, spicyKey);
  return c.json({ lyrics });
});

const port = Number(process.env.PORT ?? 3001);
serve({ fetch: app.fetch, port }, (info) => {
  console.log(`Muze API listening on http://localhost:${info.port}`);
});
