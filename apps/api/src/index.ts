import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import {
  getAlbumDetail,
  getArtistDetail,
  getInnertube,
  getTrackDetails,
  getTrackRadio,
  resolveAudioStream,
  searchCatalog,
  type StreamSource,
} from "./innertube.ts";
import { fetchLyrics } from "./lyrics.ts";

export const app = new Hono();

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
const streamPending = new Map<string, Promise<StreamSource>>();
const STREAM_TTL_MS = 10 * 60 * 1000;
const STREAM_CACHE_MAX = 50;

// Bounded head-chunk cache holds opening 256KB (moov atom + initial audio) for instant play start
const HEAD_BYTES = 262144;
const HEAD_CACHE_MAX = 12;

interface HeadChunk {
  bytes: Uint8Array<ArrayBuffer>;
  totalLength: number;
  mimeType: string;
  expiresAt: number;
}

const headCache = new Map<string, HeadChunk>();
const headPending = new Map<string, Promise<HeadChunk | null>>();

function setBoundedMap<V>(map: Map<string, V>, key: string, value: V, maxSize: number): void {
  if (map.has(key)) map.delete(key);
  while (map.size >= maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
  map.set(key, value);
}

async function getCachedStream(videoId: string, forceRefresh = false): Promise<StreamSource> {
  const now = Date.now();
  if (!forceRefresh) {
    const cached = streamCache.get(videoId);
    if (cached && cached.expiresAt > now) {
      return cached.source;
    }
    const pending = streamPending.get(videoId);
    if (pending) return pending;
  }

  const job = resolveAudioStream(videoId)
    .then((source) => {
      setBoundedMap(streamCache, videoId, { source, expiresAt: Date.now() + STREAM_TTL_MS }, STREAM_CACHE_MAX);
      return source;
    })
    .finally(() => {
      if (streamPending.get(videoId) === job) {
        streamPending.delete(videoId);
      }
    });

  streamPending.set(videoId, job);
  return job;
}

async function fetchWithRefresh(
  videoId: string,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<{ source: StreamSource; upstream: Response }> {
  let source = await getCachedStream(videoId);
  let upstream = await fetch(source.url, { headers, signal });

  // Stale or throttled cached URL: evict and re-resolve once before failing
  if (upstream.status === 403 || upstream.status === 410) {
    streamCache.delete(videoId);
    source = await getCachedStream(videoId, true);
    upstream = await fetch(source.url, { headers, signal });
  }

  return { source, upstream };
}

async function warmTrackHead(videoId: string): Promise<HeadChunk | null> {
  const now = Date.now();
  const cached = headCache.get(videoId);
  if (cached && cached.expiresAt > now) {
    return cached;
  }
  const existing = headPending.get(videoId);
  if (existing) return existing;

  const job = (async (): Promise<HeadChunk | null> => {
    const { source, upstream } = await fetchWithRefresh(videoId, {
      Range: `bytes=0-${HEAD_BYTES - 1}`,
    });
    if (!upstream.ok && upstream.status !== 206) {
      streamCache.delete(videoId);
      return null;
    }
    const buffer = await upstream.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const cr = upstream.headers.get("content-range");
    const totalMatch = cr?.match(/\/(\d+)$/);
    const totalLength = totalMatch
      ? Number(totalMatch[1])
      : Number(upstream.headers.get("content-length") ?? bytes.byteLength) || bytes.byteLength;
    const chunk: HeadChunk = {
      bytes,
      totalLength,
      mimeType: upstream.headers.get("content-type") ?? source.mimeType,
      expiresAt: Date.now() + STREAM_TTL_MS,
    };
    setBoundedMap(headCache, videoId, chunk, HEAD_CACHE_MAX);
    return chunk;
  })()
    .catch(() => null)
    .finally(() => {
      if (headPending.get(videoId) === job) {
        headPending.delete(videoId);
      }
    });

  headPending.set(videoId, job);
  return job;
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

app.get("/api/tracks/:id/prepare", async (c) => {
  const videoId = c.req.param("id");
  if (!/^[\w-]{6,20}$/.test(videoId)) {
    return c.json({ error: "Invalid track id" }, 400);
  }
  const head = await warmTrackHead(videoId);
  if (!head) {
    return c.json({ error: "Unable to prepare track stream" }, 502);
  }
  return c.json({ ok: true });
});

app.get("/api/tracks/:id/stream", async (c) => {
  const videoId = c.req.param("id");
  if (!/^[\w-]{6,20}$/.test(videoId)) {
    return c.json({ error: "Invalid track id" }, 400);
  }

  try {
    const range = c.req.header("range");
    const match = range?.match(/^bytes=(\d+)-(\d*)$/);
    const start = match ? Number(match[1]) : 0;
    const end = match && match[2] ? Number(match[2]) : undefined;

    const cachedHead = headCache.get(videoId);
    const freshHead = cachedHead && cachedHead.expiresAt > Date.now() ? cachedHead : undefined;

    if (freshHead && start === 0) {
      if (match && end !== undefined && end < freshHead.bytes.byteLength) {
        const slice = freshHead.bytes.slice(0, end + 1);
        const headers = new Headers();
        headers.set("Content-Type", freshHead.mimeType);
        headers.set("Accept-Ranges", "bytes");
        headers.set("Content-Length", String(slice.byteLength));
        headers.set("Content-Range", `bytes 0-${end}/${freshHead.totalLength}`);
        return new Response(slice, { status: 206, headers });
      }

      if (freshHead.bytes.byteLength >= freshHead.totalLength) {
        const headers = new Headers();
        headers.set("Content-Type", freshHead.mimeType);
        headers.set("Accept-Ranges", "bytes");
        headers.set("Content-Length", String(freshHead.bytes.byteLength));
        if (match) {
          headers.set(
            "Content-Range",
            `bytes 0-${freshHead.totalLength - 1}/${freshHead.totalLength}`,
          );
        }
        return new Response(freshHead.bytes.slice(), { status: match ? 206 : 200, headers });
      }

      const respEnd =
        end !== undefined ? Math.min(end, freshHead.totalLength - 1) : freshHead.totalLength - 1;
      const respLength = respEnd + 1;
      const tailRange = `bytes=${freshHead.bytes.byteLength}-${end !== undefined ? respEnd : ""}`;
      const tailAc = new AbortController();
      let tailReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
      let tailPromise: Promise<Response> | null = null;

      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(freshHead.bytes);
          tailPromise = fetchWithRefresh(videoId, { Range: tailRange }, tailAc.signal).then(
            ({ upstream }) => upstream,
          );
        },
        async pull(controller) {
          if (!tailReader) {
            const upstream = await tailPromise!;
            if (!upstream.ok && upstream.status !== 206) {
              streamCache.delete(videoId);
              controller.error(new Error(`Upstream returned ${upstream.status}`));
              return;
            }
            if (!upstream.body) {
              controller.close();
              return;
            }
            tailReader = upstream.body.getReader();
          }
          const { done, value } = await tailReader.read();
          if (done) {
            controller.close();
            return;
          }
          controller.enqueue(value);
        },
        cancel() {
          tailAc.abort();
          void tailReader?.cancel().catch(() => {});
        },
      });

      const headers = new Headers();
      headers.set("Content-Type", freshHead.mimeType);
      headers.set("Accept-Ranges", "bytes");
      headers.set("Content-Length", String(respLength));
      if (match) {
        headers.set("Content-Range", `bytes 0-${respEnd}/${freshHead.totalLength}`);
      }
      return new Response(body, { status: match ? 206 : 200, headers });
    }

    const upstreamHeaders: Record<string, string> = {};
    if (range) upstreamHeaders["Range"] = range;

    const { source, upstream } = await fetchWithRefresh(videoId, upstreamHeaders);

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

const detailsCache = new Map<string, { details: Awaited<ReturnType<typeof getTrackDetails>>; expiresAt: number }>();
const DETAILS_TTL_MS = 30 * 60 * 1000;
const DETAILS_CACHE_MAX = 50;

const radioCache = new Map<string, { tracks: Awaited<ReturnType<typeof getTrackRadio>>; expiresAt: number }>();
const RADIO_CACHE_MAX = 40;

app.get("/api/tracks/:id/radio", async (c) => {
  const videoId = c.req.param("id");
  if (!/^[\w-]{6,20}$/.test(videoId)) {
    return c.json({ error: "Invalid track id" }, 400);
  }
  const now = Date.now();
  const cached = radioCache.get(videoId);
  if (cached && cached.expiresAt > now) {
    return c.json({ tracks: cached.tracks });
  }
  try {
    const tracks = await getTrackRadio(videoId);
    setBoundedMap(radioCache, videoId, { tracks, expiresAt: now + DETAILS_TTL_MS }, RADIO_CACHE_MAX);
    return c.json({ tracks });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load radio";
    return c.json({ error: message }, 502);
  }
});

app.get("/api/tracks/:id/details", async (c) => {
  const videoId = c.req.param("id");
  if (!/^[\w-]{6,20}$/.test(videoId)) {
    return c.json({ error: "Invalid track id" }, 400);
  }
  const artist = c.req.query("artist")?.trim();
  if (!artist) {
    return c.json({ error: "Missing artist" }, 400);
  }
  const artistId = c.req.query("artistId")?.trim() || undefined;
  const cacheKey = `${videoId}::${artist.toLowerCase()}::${artistId ?? ""}`;
  const now = Date.now();
  const cached = detailsCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return c.json({ details: cached.details });
  }

  try {
    const details = await getTrackDetails(videoId, artist, artistId);
    setBoundedMap(detailsCache, cacheKey, { details, expiresAt: now + DETAILS_TTL_MS }, DETAILS_CACHE_MAX);
    return c.json({ details });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load track details";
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
if (process.env.MUZE_NO_SERVE !== "1") {
  serve({ fetch: app.fetch, port }, (info) => {
    console.log(`Muze API listening on http://localhost:${info.port}`);
  });
  // Warm InnerTube session/player script on boot so the first play skips cold init
  void getInnertube().catch(() => {});
}
