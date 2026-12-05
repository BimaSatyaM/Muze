import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import {
  findOfficialMusicVideo,
  getAlbumDetail,
  getArtistDetail,
  getBrowseMoodCovers,
  getHomeFeedData,
  getInnertube,
  getPersonalizedRecommendations,
  getRemotePlaylist,
  getSearchSuggestions,
  getTrackDetails,
  getTrackRadio,
  resolveAudioStream,
  resolveVideoStream,
  searchCatalog,
  type StreamSource,
} from "./innertube.ts";
import { fetchLyrics } from "./lyrics.ts";
import {
  normalizeAudioQuality,
  type AudioQuality,
  type HomeFeedData,
  type RemotePlaylistDetail,
  type Track,
  type TrackMusicVideo,
} from "@muze/core";

export const app = new Hono();

app.use(
  "/api/*",
  cors({
    origin: ["http://localhost:5173", "http://127.0.0.1:5173"],
    allowMethods: ["GET", "OPTIONS"],
    allowHeaders: ["X-Spicy-Lyrics-Key"],
    exposeHeaders: ["X-Muze-Stream-Mode", "X-Muze-Stream-Bitrate", "X-Muze-Stream-Itag"],
  }),
);

type StreamKind = "audio" | "video";

function streamCacheKey(videoId: string, kind: StreamKind, quality: AudioQuality): string {
  return kind === "video" ? `${videoId}:video` : `${videoId}:audio:${quality}`;
}

function applyStreamMetaHeaders(
  headers: Headers,
  meta: { itag?: number; bitrate?: number; audioOnly?: boolean },
): void {
  headers.set("X-Muze-Stream-Mode", meta.audioOnly ? "audio-only" : "progressive");
  if (typeof meta.bitrate === "number" && meta.bitrate > 0) {
    headers.set("X-Muze-Stream-Bitrate", String(meta.bitrate));
  }
  if (typeof meta.itag === "number" && meta.itag > 0) {
    headers.set("X-Muze-Stream-Itag", String(meta.itag));
  }
}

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
  itag?: number;
  bitrate?: number;
  audioOnly?: boolean;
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

async function getCachedStream(
  videoId: string,
  kind: StreamKind,
  quality: AudioQuality = "normal",
  forceRefresh = false,
): Promise<StreamSource> {
  const key = streamCacheKey(videoId, kind, quality);
  const now = Date.now();
  if (!forceRefresh) {
    const cached = streamCache.get(key);
    if (cached && cached.expiresAt > now) {
      return cached.source;
    }
    const pending = streamPending.get(key);
    if (pending) return pending;
  }

  const resolver =
    kind === "video" ? resolveVideoStream(videoId) : resolveAudioStream(videoId, quality);

  const job = resolver
    .then((source) => {
      setBoundedMap(streamCache, key, { source, expiresAt: Date.now() + STREAM_TTL_MS }, STREAM_CACHE_MAX);
      return source;
    })
    .finally(() => {
      if (streamPending.get(key) === job) {
        streamPending.delete(key);
      }
    });

  streamPending.set(key, job);
  return job;
}

async function fetchWithRefresh(
  videoId: string,
  kind: StreamKind,
  quality: AudioQuality,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<{ source: StreamSource; upstream: Response }> {
  const key = streamCacheKey(videoId, kind, quality);
  let source = await getCachedStream(videoId, kind, quality);
  let upstream = await fetch(source.url, { headers, signal });

  // Stale or throttled cached URL: evict and re-resolve once before failing
  if (upstream.status === 403 || upstream.status === 410) {
    streamCache.delete(key);
    source = await getCachedStream(videoId, kind, quality, true);
    upstream = await fetch(source.url, { headers, signal });
  }

  return { source, upstream };
}

async function warmTrackHead(
  videoId: string,
  kind: StreamKind,
  quality: AudioQuality = "normal",
): Promise<HeadChunk | null> {
  const key = streamCacheKey(videoId, kind, quality);
  const now = Date.now();
  const cached = headCache.get(key);
  if (cached && cached.expiresAt > now) {
    return cached;
  }
  const existing = headPending.get(key);
  if (existing) return existing;

  const job = (async (): Promise<HeadChunk | null> => {
    const { source, upstream } = await fetchWithRefresh(videoId, kind, quality, {
      Range: `bytes=0-${HEAD_BYTES - 1}`,
    });
    if (!upstream.ok && upstream.status !== 206) {
      streamCache.delete(key);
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
      itag: source.itag,
      bitrate: source.bitrate,
      audioOnly: source.audioOnly,
      expiresAt: Date.now() + STREAM_TTL_MS,
    };
    setBoundedMap(headCache, key, chunk, HEAD_CACHE_MAX);
    return chunk;
  })()
    .catch(() => null)
    .finally(() => {
      if (headPending.get(key) === job) {
        headPending.delete(key);
      }
    });

  headPending.set(key, job);
  return job;
}

app.get("/api/health", (c) => c.json({ ok: true }));

app.get("/api/search/browse", async (c) => {
  try {
    const covers = await cachedAsync(browseCoversCache, "default", BROWSE_TTL_MS, 1, getBrowseMoodCovers);
    return c.json({ covers });
  } catch {
    return c.json({ covers: {} });
  }
});

app.get("/api/search/suggestions", async (c) => {
  const q = c.req.query("q")?.trim();
  if (!q) {
    return c.json({ queries: [], tracks: [], artists: [], albums: [] });
  }
  try {
    const suggestions = await cachedAsync(
      suggestionsCache,
      q.toLowerCase(),
      SEARCH_TTL_MS,
      150,
      () => getSearchSuggestions(q),
    );
    return c.json(suggestions);
  } catch {
    return c.json({ queries: [], tracks: [], artists: [], albums: [] });
  }
});

app.get("/api/search", async (c) => {
  const q = c.req.query("q")?.trim();
  if (!q) {
    return c.json({ error: "Missing search query" }, 400);
  }
  try {
    const results = await cachedAsync(searchCache, q.toLowerCase(), SEARCH_TTL_MS, 60, () =>
      searchCatalog(q),
    );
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
    const album = await cachedAsync(albumCache, id, HOME_TTL_MS, 40, () => getAlbumDetail(id));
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
    const artist = await cachedAsync(artistCache, id, HOME_TTL_MS, 40, () => getArtistDetail(id));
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
  const kind: StreamKind = c.req.query("video") === "1" ? "video" : "audio";
  const quality = kind === "video" ? "hifi" : normalizeAudioQuality(c.req.query("quality"));
  const head = await warmTrackHead(videoId, kind, quality);
  if (!head) {
    return c.json({ error: "Unable to prepare track stream" }, 502);
  }
  return c.json({
    ok: true,
    stream: {
      mimeType: head.mimeType,
      itag: head.itag,
      bitrate: head.bitrate,
      audioOnly: Boolean(head.audioOnly),
    },
  });
});

app.get("/api/tracks/:id/stream", async (c) => {
  const videoId = c.req.param("id");
  if (!/^[\w-]{6,20}$/.test(videoId)) {
    return c.json({ error: "Invalid track id" }, 400);
  }
  const requireVideo = c.req.query("video") === "1";
  const kind: StreamKind = requireVideo ? "video" : "audio";
  const quality = requireVideo ? "hifi" : normalizeAudioQuality(c.req.query("quality"));
  const cacheKey = streamCacheKey(videoId, kind, quality);

  try {
    const range = c.req.header("range");
    const match = range?.match(/^bytes=(\d+)-(\d*)$/);
    const start = match ? Number(match[1]) : 0;
    const end = match && match[2] ? Number(match[2]) : undefined;

    const cachedHead = headCache.get(cacheKey);
    const freshHead = cachedHead && cachedHead.expiresAt > Date.now() ? cachedHead : undefined;

    if (freshHead && start === 0) {
      if (requireVideo && !freshHead.mimeType.startsWith("video/")) {
        return c.json({ error: "No video stream available" }, 404);
      }
      if (match && end !== undefined && end < freshHead.bytes.byteLength) {
        const slice = freshHead.bytes.slice(0, end + 1);
        const headers = new Headers();
        headers.set("Content-Type", freshHead.mimeType);
        headers.set("Accept-Ranges", "bytes");
        headers.set("Content-Length", String(slice.byteLength));
        headers.set("Content-Range", `bytes 0-${end}/${freshHead.totalLength}`);
        applyStreamMetaHeaders(headers, freshHead);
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
        applyStreamMetaHeaders(headers, freshHead);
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
          tailPromise = fetchWithRefresh(videoId, kind, quality, { Range: tailRange }, tailAc.signal).then(
            ({ upstream }) => upstream,
          );
        },
        async pull(controller) {
          if (!tailReader) {
            const upstream = await tailPromise!;
            if (!upstream.ok && upstream.status !== 206) {
              streamCache.delete(cacheKey);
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
      applyStreamMetaHeaders(headers, freshHead);
      return new Response(body, { status: match ? 206 : 200, headers });
    }

    const upstreamHeaders: Record<string, string> = {};
    if (range) upstreamHeaders["Range"] = range;

    const { source, upstream } = await fetchWithRefresh(videoId, kind, quality, upstreamHeaders);

    if (!upstream.ok && upstream.status !== 206) {
      streamCache.delete(cacheKey);
      return c.json({ error: `Upstream returned ${upstream.status}` }, 502);
    }

    const resolvedMime = upstream.headers.get("content-type") ?? source.mimeType;
    if (requireVideo && !resolvedMime.startsWith("video/")) {
      void upstream.body?.cancel().catch(() => {});
      return c.json({ error: "No video stream available" }, 404);
    }

    const headers = new Headers();
    headers.set("Content-Type", resolvedMime);
    headers.set("Accept-Ranges", "bytes");
    const contentLength = upstream.headers.get("content-length");
    if (contentLength) headers.set("Content-Length", contentLength);
    const contentRange = upstream.headers.get("content-range");
    if (contentRange) headers.set("Content-Range", contentRange);
    applyStreamMetaHeaders(headers, source);

    return new Response(upstream.body, {
      status: upstream.status,
      headers,
    });
  } catch (err) {
    streamCache.delete(cacheKey);
    const message = err instanceof Error ? err.message : "Stream failed";
    return c.json({ error: message }, 502);
  }
});

interface TimedCacheEntry<T> {
  value: T;
  expiresAt: number;
}

interface ResourceCache<T> {
  entries: Map<string, TimedCacheEntry<T>>;
  pending: Map<string, Promise<T>>;
}

function createResourceCache<T>(): ResourceCache<T> {
  return { entries: new Map(), pending: new Map() };
}

async function cachedAsync<T>(
  cache: ResourceCache<T>,
  key: string,
  ttlMs: number,
  maxSize: number,
  fetcher: () => Promise<T>,
): Promise<T> {
  const now = Date.now();
  const hit = cache.entries.get(key);
  if (hit && hit.expiresAt > now) {
    return hit.value;
  }
  const inflight = cache.pending.get(key);
  if (inflight) return inflight;

  const job = fetcher()
    .then((value) => {
      setBoundedMap(cache.entries, key, { value, expiresAt: Date.now() + ttlMs }, maxSize);
      return value;
    })
    .finally(() => {
      if (cache.pending.get(key) === job) {
        cache.pending.delete(key);
      }
    });

  cache.pending.set(key, job);
  return job;
}

const SEARCH_TTL_MS = 5 * 60 * 1000;
const HOME_TTL_MS = 15 * 60 * 1000;
const DETAILS_TTL_MS = 30 * 60 * 1000;
const BROWSE_TTL_MS = 24 * 60 * 60 * 1000;

const searchCache = createResourceCache<Awaited<ReturnType<typeof searchCatalog>>>();
const suggestionsCache = createResourceCache<Awaited<ReturnType<typeof getSearchSuggestions>>>();
const browseCoversCache = createResourceCache<Record<string, string>>();
const albumCache = createResourceCache<Awaited<ReturnType<typeof getAlbumDetail>>>();
const artistCache = createResourceCache<Awaited<ReturnType<typeof getArtistDetail>>>();
const homeFeedCache = createResourceCache<HomeFeedData>();
const forYouCache = createResourceCache<Track[]>();
const remotePlaylistCache = createResourceCache<RemotePlaylistDetail | null>();
const mvCache = createResourceCache<TrackMusicVideo | null>();
const radioCache = createResourceCache<Track[]>();
const detailsCache = createResourceCache<Awaited<ReturnType<typeof getTrackDetails>>>();
const lyricsCache = createResourceCache<Awaited<ReturnType<typeof fetchLyrics>>>();

app.get("/api/home/feed", async (c) => {
  try {
    const feed = await cachedAsync(homeFeedCache, "default", HOME_TTL_MS, 1, getHomeFeedData);
    return c.json({ feed });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load home feed";
    return c.json({ error: message }, 502);
  }
});

app.get("/api/home/for-you", async (c) => {
  const rawSeeds = c.req.query("seeds")?.trim() ?? "";
  const seeds = Array.from(
    new Set(
      rawSeeds
        .split(",")
        .map((s) => s.trim())
        .filter((s) => /^[\w-]{6,20}$/.test(s)),
    ),
  ).slice(0, 3);
  if (seeds.length === 0) {
    return c.json({ tracks: [] });
  }

  try {
    const tracks = await cachedAsync(
      forYouCache,
      seeds.join(","),
      HOME_TTL_MS,
      50,
      () => getPersonalizedRecommendations(seeds, 16),
    );
    return c.json({ tracks });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load recommendations";
    return c.json({ error: message }, 502);
  }
});

app.get("/api/playlists/:id", async (c) => {
  const id = c.req.param("id");
  if (!/^[\w-]{6,96}$/.test(id)) {
    return c.json({ error: "Invalid playlist id" }, 400);
  }
  try {
    const playlist = await cachedAsync(remotePlaylistCache, id, HOME_TTL_MS, 40, () =>
      getRemotePlaylist(id),
    );
    if (!playlist) {
      return c.json({ error: "Playlist not found" }, 404);
    }
    return c.json({ playlist });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load playlist";
    return c.json({ error: message }, 502);
  }
});

app.get("/api/tracks/:id/mv", async (c) => {
  const videoId = c.req.param("id");
  if (!/^[\w-]{6,20}$/.test(videoId)) {
    return c.json({ error: "Invalid track id" }, 400);
  }
  const title = c.req.query("title")?.trim();
  const artist = c.req.query("artist")?.trim();
  if (!title || !artist) {
    return c.json({ error: "Missing title or artist" }, 400);
  }
  const artistId = c.req.query("artistId")?.trim() || undefined;
  const durationRaw = c.req.query("duration");
  const durationSec = durationRaw ? Number(durationRaw) : undefined;
  const cacheKey = `${videoId}::${title.toLowerCase()}::${artist.toLowerCase()}`;

  try {
    const mv = await cachedAsync(mvCache, cacheKey, DETAILS_TTL_MS, 200, () =>
      findOfficialMusicVideo({
        title,
        artist,
        artistId,
        durationSec,
        excludeVideoId: videoId,
      }),
    );
    return c.json({ mv });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to find music video";
    return c.json({ error: message }, 502);
  }
});

app.get("/api/tracks/:id/radio", async (c) => {
  const videoId = c.req.param("id");
  if (!/^[\w-]{6,20}$/.test(videoId)) {
    return c.json({ error: "Invalid track id" }, 400);
  }
  try {
    const tracks = await cachedAsync(radioCache, videoId, DETAILS_TTL_MS, 40, () =>
      getTrackRadio(videoId),
    );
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

  try {
    const details = await cachedAsync(detailsCache, cacheKey, DETAILS_TTL_MS, 50, () =>
      getTrackDetails(videoId, artist, artistId),
    );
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
  const cacheKey = `${videoId ?? ""}::${title.toLowerCase()}::${artist.toLowerCase()}::${spicyKey ?? ""}`;

  const lyrics = await cachedAsync(lyricsCache, cacheKey, DETAILS_TTL_MS, 200, () =>
    fetchLyrics({ videoId, title, artist, durationSec }, spicyKey),
  );
  return c.json({ lyrics });
});

const port = Number(process.env.PORT ?? 3001);
if (process.env.MUZE_NO_SERVE !== "1") {
  serve({ fetch: app.fetch, port }, (info) => {
    console.log(`Muze API listening on http://localhost:${info.port}`);
  });
  // Warm InnerTube + Home feed on boot so first Home open and first play skip cold init
  void getInnertube()
    .then(() => cachedAsync(homeFeedCache, "default", HOME_TTL_MS, 1, getHomeFeedData))
    .catch(() => {});
}
