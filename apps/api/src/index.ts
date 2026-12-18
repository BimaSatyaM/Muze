import fs from "node:fs";
import net from "node:net";
import path from "node:path";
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
  getProfileDetail,
  getRemotePlaylist,
  getSearchSuggestions,
  getSmartTrackRadio,
  getTrackDetails,
  getTrackRadio,
  getYtMusicAccountProfile,
  inspectPlaylistImportUrl,
  isYtMusicAuthenticated,
  resetInnertubeSession,
  resolveAudioStream,
  resolveImportedTrack,
  resolveVideoStream,
  searchCatalog,
  setYtMusicCookie,
  syncYtMusicLibrary,
  type StreamSource,
} from "./innertube.ts";
import { fetchLyrics } from "./lyrics.ts";
import {
  normalizeAudioQuality,
  normalizeYtMusicCookie,
  type AudioQuality,
  type HomeFeedData,
  type RemotePlaylistDetail,
  type SmartRadioOptions,
  type Track,
  type TrackMusicVideo,
} from "@muze/core";

export const app = new Hono();

const ALLOWED_ORIGINS = new Set([
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://tauri.localhost",
  "https://tauri.localhost",
  "tauri://localhost",
]);

function isAllowedOrigin(origin: string): boolean {
  if (!origin) return true;
  if (ALLOWED_ORIGINS.has(origin)) return true;
  return /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(origin);
}

app.use(
  "/api/*",
  cors({
    origin: (origin) => (isAllowedOrigin(origin) ? origin : "http://localhost:5173"),
    allowMethods: ["GET", "POST", "OPTIONS"],
    allowHeaders: ["Content-Type", "X-Spicy-Lyrics-Key", "X-Muze-Client"],
    exposeHeaders: ["X-Muze-Stream-Mode", "X-Muze-Stream-Bitrate", "X-Muze-Stream-Itag"],
  }),
);

function getYtmAuthFilePath(): string | null {
  const localAppData = process.env.LOCALAPPDATA?.trim();
  if (localAppData) {
    return path.join(localAppData, "Muze", "ytm-auth.json");
  }
  const home = process.env.HOME?.trim();
  if (home) {
    return path.join(home, ".config", "muze", "ytm-auth.json");
  }
  return null;
}

function reloadYtmCookieFromDisk(): void {
  const authPath = getYtmAuthFilePath();
  if (!authPath) return;
  try {
    if (!fs.existsSync(authPath)) {
      if (setYtMusicCookie(null)) {
        streamCache.clear();
        headCache.clear();
      }
      return;
    }
    const raw = fs.readFileSync(authPath, "utf8");
    const parsed = JSON.parse(raw) as { cookie?: string };
    if (setYtMusicCookie(parsed.cookie ?? null)) {
      streamCache.clear();
      headCache.clear();
    }
  } catch {
    // Ignore unreadable auth file
  }
}

function writeYtmCookieToDisk(cookie: string | null): void {
  const authPath = getYtmAuthFilePath();
  if (!authPath) return;
  try {
    if (!cookie) {
      if (fs.existsSync(authPath)) fs.unlinkSync(authPath);
      return;
    }
    fs.mkdirSync(path.dirname(authPath), { recursive: true });
    fs.writeFileSync(authPath, JSON.stringify({ cookie }), "utf8");
  } catch {
    // Ignore disk persistence failures in dev mode
  }
}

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
const STREAM_CHUNK_BYTES = 2 * 1024 * 1024;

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
    kind === "video"
      ? resolveVideoStream(videoId)
      : resolveAudioStream(videoId, quality, !forceRefresh);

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
  forceRefresh = false,
): Promise<{ source: StreamSource; upstream: Response }> {
  const key = streamCacheKey(videoId, kind, quality);
  if (forceRefresh) {
    streamCache.delete(key);
    headCache.delete(key);
  }
  let source = await getCachedStream(videoId, kind, quality, forceRefresh);
  let upstream = await fetch(source.url, { headers, signal });

  // Stale or throttled cached URL: evict, rotate expired session if needed, and re-resolve once
  if (upstream.status === 403 || upstream.status === 410) {
    streamCache.delete(key);
    headCache.delete(key);
    if (forceRefresh) {
      resetInnertubeSession();
    }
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
    return c.json({ queries: [], tracks: [], artists: [], albums: [], playlists: [], profiles: [] });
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
    return c.json({ queries: [], tracks: [], artists: [], albums: [], playlists: [], profiles: [] });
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

app.get("/api/profiles/:id", async (c) => {
  const id = c.req.param("id");
  if (!/^[\w-]{6,64}$/.test(id)) {
    return c.json({ error: "Invalid profile id" }, 400);
  }
  try {
    const profile = await cachedAsync(profileCache, id, HOME_TTL_MS, 40, () => getProfileDetail(id));
    if (!profile) {
      return c.json({ error: "Profile not found" }, 404);
    }
    return c.json({ profile });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load profile";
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
  const forceRefresh = c.req.query("refresh") === "1";
  const kind: StreamKind = requireVideo ? "video" : "audio";
  const quality = requireVideo ? "hifi" : normalizeAudioQuality(c.req.query("quality"));
  const cacheKey = streamCacheKey(videoId, kind, quality);

  try {
    if (forceRefresh) {
      streamCache.delete(cacheKey);
      headCache.delete(cacheKey);
    }

    const range = c.req.header("range");
    const match = range?.match(/^bytes=(\d+)-(\d*)$/);
    const start = match ? Number(match[1]) : 0;
    const end = match && match[2] ? Number(match[2]) : undefined;

    const cachedHead = !forceRefresh ? headCache.get(cacheKey) : undefined;
    const freshHead = cachedHead && cachedHead.expiresAt > Date.now() ? cachedHead : undefined;

    // Serve warmed opening slice directly as HTTP 206 so the browser plays immediately and pipelines bytes=262144- natively
    if (freshHead && match && start === 0 && freshHead.bytes.byteLength > 0) {
      if (requireVideo && !freshHead.mimeType.startsWith("video/")) {
        return c.json({ error: "No video stream available" }, 404);
      }
      const maxHeadEnd = freshHead.bytes.byteLength - 1;
      if (end === undefined || end <= maxHeadEnd || freshHead.bytes.byteLength >= freshHead.totalLength) {
        const sliceEnd = end !== undefined ? Math.min(end, maxHeadEnd) : maxHeadEnd;
        const slice =
          sliceEnd === maxHeadEnd ? freshHead.bytes : freshHead.bytes.subarray(0, sliceEnd + 1);
        const headers = new Headers();
        headers.set("Content-Type", freshHead.mimeType);
        headers.set("Accept-Ranges", "bytes");
        headers.set("Content-Length", String(slice.byteLength));
        headers.set("Content-Range", `bytes 0-${sliceEnd}/${freshHead.totalLength}`);
        applyStreamMetaHeaders(headers, freshHead);
        return new Response(slice.slice(), { status: 206, headers });
      }
    }

    const buildUpstreamHeaders = (audioOnly?: boolean): Record<string, string> => {
      if (match) {
        const chunkBytes = audioOnly ? 512 * 1024 : STREAM_CHUNK_BYTES;
        const boundedEnd = end !== undefined ? end : start + chunkBytes - 1;
        return { Range: `bytes=${start}-${boundedEnd}` };
      }
      return range ? { Range: range } : {};
    };

    let source = await getCachedStream(videoId, kind, quality, forceRefresh);
    let upstream = await fetch(source.url, { headers: buildUpstreamHeaders(source.audioOnly) });
    if (upstream.status === 403 || upstream.status === 410) {
      streamCache.delete(cacheKey);
      headCache.delete(cacheKey);
      if (forceRefresh) {
        resetInnertubeSession();
      }
      source = await getCachedStream(videoId, kind, quality, true);
      upstream = await fetch(source.url, { headers: buildUpstreamHeaders(source.audioOnly) });
    }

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
const profileCache = createResourceCache<Awaited<ReturnType<typeof getProfileDetail>>>();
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
  ).slice(0, 5);
  if (seeds.length === 0) {
    return c.json({ tracks: [] });
  }
  const rawExclude = c.req.query("exclude")?.trim() ?? "";
  const exclude = Array.from(
    new Set(
      rawExclude
        .split(",")
        .map((s) => s.trim())
        .filter((s) => /^[\w-]{6,20}$/.test(s)),
    ),
  ).slice(0, 30);

  try {
    const tracks = await cachedAsync(
      forYouCache,
      `${seeds.join(",")}::${exclude.join(",")}`,
      HOME_TTL_MS,
      50,
      () => getPersonalizedRecommendations(seeds, 16, exclude),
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

app.post("/api/playlists/import/inspect", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { url?: unknown };
  const rawUrl = typeof body.url === "string" ? body.url.trim() : "";
  if (!rawUrl) {
    return c.json({ error: "Missing playlist URL" }, 400);
  }
  try {
    const result = await inspectPlaylistImportUrl(rawUrl);
    return c.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load playlist";
    return c.json({ error: message }, 400);
  }
});

app.post("/api/playlists/import/match", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    title?: unknown;
    artist?: unknown;
    durationSec?: unknown;
  };
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const artist = typeof body.artist === "string" ? body.artist.trim() : "";
  const durationSec =
    typeof body.durationSec === "number" && Number.isFinite(body.durationSec) && body.durationSec > 0
      ? Math.round(body.durationSec)
      : undefined;
  if (!title) {
    return c.json({ track: null });
  }
  try {
    const track = await resolveImportedTrack({
      title: title.slice(0, 180),
      artist: artist.slice(0, 180),
      ...(durationSec ? { durationSec } : {}),
    });
    return c.json({ track });
  } catch {
    return c.json({ track: null });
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
      getSmartTrackRadio(videoId),
    );
    return c.json({ tracks });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load radio";
    return c.json({ error: message }, 502);
  }
});

app.post("/api/tracks/:id/radio", async (c) => {
  const videoId = c.req.param("id");
  if (!/^[\w-]{6,20}$/.test(videoId)) {
    return c.json({ error: "Invalid track id" }, 400);
  }
  const body = (await c.req.json().catch(() => ({}))) as {
    seedTrack?: { title?: string; artist?: string; durationSec?: number };
    anchorIds?: unknown;
    anchorArtists?: unknown;
    excludeIds?: unknown;
    excludeTitleKeys?: unknown;
    skippedArtists?: unknown;
    tasteProfile?: {
      artistWeights?: unknown;
      favoriteTrackIds?: unknown;
      playlistClusters?: unknown;
    };
    limit?: unknown;
  };
  const cleanIdList = (val: unknown, max: number) =>
    Array.isArray(val)
      ? val
          .filter((x): x is string => typeof x === "string" && /^[\w-]{6,20}$/.test(x))
          .slice(0, max)
      : [];
  const cleanStrList = (val: unknown, max: number) =>
    Array.isArray(val)
      ? val
          .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
          .map((x) => x.trim().slice(0, 80))
          .slice(0, max)
      : [];

  const anchorIds = cleanIdList(body.anchorIds, 3);
  const excludeIds = cleanIdList(body.excludeIds, 120);
  const excludeTitleKeys = cleanStrList(body.excludeTitleKeys, 120);
  const anchorArtists = cleanStrList(body.anchorArtists, 6);
  const skippedArtists = cleanStrList(body.skippedArtists, 30);
  const limit =
    typeof body.limit === "number" && Number.isFinite(body.limit)
      ? Math.max(5, Math.min(35, Math.round(body.limit)))
      : 10;
  const seedTrack =
    body.seedTrack && typeof body.seedTrack.title === "string" && typeof body.seedTrack.artist === "string"
      ? {
          title: body.seedTrack.title.slice(0, 160),
          artist: body.seedTrack.artist.slice(0, 160),
          ...(typeof body.seedTrack.durationSec === "number"
            ? { durationSec: body.seedTrack.durationSec }
            : {}),
        }
      : undefined;

  let tasteProfile: SmartRadioOptions["tasteProfile"];
  if (body.tasteProfile && typeof body.tasteProfile === "object") {
    const artistWeights: Record<string, number> = {};
    if (body.tasteProfile.artistWeights && typeof body.tasteProfile.artistWeights === "object") {
      let count = 0;
      for (const [k, v] of Object.entries(body.tasteProfile.artistWeights as Record<string, unknown>)) {
        if (count >= 60) break;
        if (typeof k === "string" && k.trim() && typeof v === "number" && Number.isFinite(v) && v > 0) {
          artistWeights[k.trim().slice(0, 80)] = Math.min(1, v);
          count += 1;
        }
      }
    }
    const favoriteTrackIds = cleanIdList(body.tasteProfile.favoriteTrackIds, 120);
    const playlistClusters = Array.isArray(body.tasteProfile.playlistClusters)
      ? body.tasteProfile.playlistClusters
          .slice(0, 12)
          .map((raw) => {
            if (!raw || typeof raw !== "object") return null;
            const entry = raw as {
              name?: unknown;
              artistKeys?: unknown;
              trackIds?: unknown;
              sampleTracks?: unknown;
            };
            const artistKeys = cleanStrList(entry.artistKeys, 40);
            const trackIds = cleanIdList(entry.trackIds, 40);
            const sampleTracks: Track[] = Array.isArray(entry.sampleTracks)
              ? entry.sampleTracks
                  .slice(0, 10)
                  .map((t): Track | null => {
                    if (!t || typeof t !== "object") return null;
                    const o = t as Partial<Track>;
                    if (
                      typeof o.sourceId !== "string" ||
                      !/^[\w-]{6,20}$/.test(o.sourceId) ||
                      typeof o.title !== "string" ||
                      !o.title.trim() ||
                      typeof o.artist !== "string" ||
                      !o.artist.trim()
                    ) {
                      return null;
                    }
                    return {
                      id: `ytmusic:${o.sourceId}`,
                      sourceType: "ytmusic",
                      sourceId: o.sourceId,
                      title: o.title.trim().slice(0, 160),
                      artist: o.artist.trim().slice(0, 160),
                      ...(typeof o.artistId === "string" && o.artistId ? { artistId: o.artistId.slice(0, 60) } : {}),
                      ...(typeof o.album === "string" && o.album ? { album: o.album.slice(0, 160) } : {}),
                      durationSec:
                        typeof o.durationSec === "number" && Number.isFinite(o.durationSec) && o.durationSec >= 0
                          ? Math.round(o.durationSec)
                          : 0,
                      thumbnailUrl: typeof o.thumbnailUrl === "string" ? o.thumbnailUrl.slice(0, 500) : "",
                    };
                  })
                  .filter((x): x is Track => x !== null)
              : [];
            if (artistKeys.length === 0 && trackIds.length === 0) return null;
            return {
              name: typeof entry.name === "string" ? entry.name.trim().slice(0, 60) : "",
              artistKeys,
              trackIds,
              ...(sampleTracks.length > 0 ? { sampleTracks } : {}),
            };
          })
          .filter((x): x is NonNullable<typeof x> => x !== null)
      : [];
    if (
      Object.keys(artistWeights).length > 0 ||
      favoriteTrackIds.length > 0 ||
      playlistClusters.length > 0
    ) {
      tasteProfile = {
        artistWeights,
        ...(favoriteTrackIds.length > 0 ? { favoriteTrackIds } : {}),
        ...(playlistClusters.length > 0 ? { playlistClusters } : {}),
      };
    }
  }

  const isSimpleRequest =
    anchorIds.length === 0 &&
    excludeIds.length === 0 &&
    excludeTitleKeys.length === 0 &&
    skippedArtists.length === 0 &&
    !tasteProfile;
  try {
    const tracks = isSimpleRequest
      ? await cachedAsync(radioCache, `${videoId}::${seedTrack?.title ?? ""}`, DETAILS_TTL_MS, 40, () =>
          getSmartTrackRadio(videoId, { seedTrack, limit }),
        )
      : await getSmartTrackRadio(videoId, {
          seedTrack,
          anchorIds,
          anchorArtists,
          excludeIds,
          excludeTitleKeys,
          skippedArtists,
          tasteProfile,
          limit,
        });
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
  const album = c.req.query("album")?.trim() || undefined;
  const durationRaw = c.req.query("duration");
  const parsedDuration = durationRaw ? Number(durationRaw) : Number.NaN;
  const durationSec = Number.isFinite(parsedDuration) && parsedDuration > 0 ? parsedDuration : undefined;
  const spicyKey = c.req.header("x-spicy-lyrics-key")?.trim();
  const cacheKey = `v2::${videoId ?? ""}::${title.toLowerCase()}::${artist.toLowerCase()}::${(album ?? "").toLowerCase()}::${durationSec ? Math.round(durationSec) : 0}::${spicyKey ?? ""}`;

  const lyrics = await cachedAsync(lyricsCache, cacheKey, DETAILS_TTL_MS, 200, () =>
    fetchLyrics({ videoId, title, artist, album, durationSec }, spicyKey),
  );
  if (!lyrics) {
    lyricsCache.entries.delete(cacheKey);
  } else if (lyrics.syncType !== "word") {
    const entry = lyricsCache.entries.get(cacheKey);
    if (entry) {
      entry.expiresAt = Math.min(entry.expiresAt, Date.now() + 2 * 60 * 1000);
    }
  }
  return c.json({ lyrics });
});

app.get("/api/ytm/status", async (c) => {
  reloadYtmCookieFromDisk();
  const signedIn = isYtMusicAuthenticated();
  const account = signedIn ? await getYtMusicAccountProfile() : null;
  return c.json({ signedIn, account });
});

app.post("/api/ytm/cookie", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { cookie?: string };
  const normalized = normalizeYtMusicCookie(body.cookie);
  if (!normalized) {
    return c.json({ error: "Invalid YouTube Music cookie (missing SAPISID or SID)" }, 400);
  }
  setYtMusicCookie(normalized);
  writeYtmCookieToDisk(normalized);
  streamCache.clear();
  headCache.clear();
  homeFeedCache.entries.clear();
  const account = await getYtMusicAccountProfile();
  return c.json({ ok: true, signedIn: true, account });
});

app.post("/api/ytm/logout", (c) => {
  setYtMusicCookie(null);
  writeYtmCookieToDisk(null);
  streamCache.clear();
  headCache.clear();
  homeFeedCache.entries.clear();
  return c.json({ ok: true, signedIn: false });
});

const DISCORD_CLIENT_ID = "1580609963846410381";
const DISCORD_MUZE_LOGO_URL =
  "https://cdn.discordapp.com/app-icons/1580609963846410381/19ba50be18c88e73173a686ca5d41762.png?size=256";

interface DevDiscordPayload {
  active: boolean;
  paused?: boolean;
  title?: string;
  artist?: string;
  album?: string;
  thumbnailUrl?: string;
  sourceId?: string;
  positionSec?: number;
  durationSec?: number;
  startTimestamp?: number;
  endTimestamp?: number;
}

function clampDiscordField(raw: string | undefined, fallback: string): string {
  const base = (raw ?? "").trim() || fallback;
  const chars = Array.from(base);
  if (chars.length < 2) return `${base} `;
  if (chars.length > 120) return `${chars.slice(0, 117).join("")}...`;
  return base;
}

function formatDiscordClock(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const pad = (n: number) => String(n).padStart(2, "0");
  if (safe >= 3600) {
    return `${Math.floor(safe / 3600)}:${pad(Math.floor((safe % 3600) / 60))}:${pad(safe % 60)}`;
  }
  return `${Math.floor(safe / 60)}:${pad(safe % 60)}`;
}

function formatDiscordArtist(
  raw: string | undefined,
  paused: boolean,
  positionSec?: number,
  durationSec?: number,
): string {
  const base = (raw ?? "").trim() || "Unknown artist";
  if (!paused) return clampDiscordField(base, "Unknown artist");
  const hasPos = typeof positionSec === "number" && Number.isFinite(positionSec) && positionSec >= 0;
  const hasDur = typeof durationSec === "number" && Number.isFinite(durationSec) && durationSec > 0;
  const suffix = hasPos && hasDur
    ? ` \u00B7 Paused (${formatDiscordClock(Math.min(positionSec, durationSec))} / ${formatDiscordClock(durationSec)})`
    : hasPos
      ? ` \u00B7 Paused (${formatDiscordClock(positionSec)})`
      : " \u00B7 Paused";
  const maxBase = Math.max(0, 120 - Array.from(suffix).length);
  const chars = Array.from(base);
  if (chars.length > maxBase) {
    return `${chars.slice(0, Math.max(0, maxBase - 3)).join("")}...${suffix}`;
  }
  return `${base}${suffix}`;
}

function encodeDiscordFrame(opcode: number, payload: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  const frame = Buffer.allocUnsafe(8 + body.length);
  frame.writeUInt32LE(opcode, 0);
  frame.writeUInt32LE(body.length, 4);
  body.copy(frame, 8);
  return frame;
}

let devDiscordSocket: net.Socket | null = null;
let devDiscordReady = false;
let devDiscordConnecting = false;
let devDiscordPending: DevDiscordPayload | null = null;
let devDiscordNonce = 0;

function writeDevDiscordActivity(payload: DevDiscordPayload): void {
  if (!devDiscordSocket || !devDiscordReady) return;
  devDiscordNonce += 1;
  const nonce = `muze-dev-${devDiscordNonce}`;
  if (!payload.active) {
    devDiscordSocket.write(
      encodeDiscordFrame(1, {
        cmd: "SET_ACTIVITY",
        args: { pid: process.pid, activity: null },
        nonce,
      }),
    );
    return;
  }

  const sid = payload.sourceId?.trim();
  const safeSid = sid && /^[A-Za-z0-9_-]{1,24}$/.test(sid) ? sid : undefined;
  const hasTrack = Boolean(payload.title?.trim() || safeSid);
  if (!hasTrack) {
    devDiscordSocket.write(
      encodeDiscordFrame(1, {
        cmd: "SET_ACTIVITY",
        args: {
          pid: process.pid,
          activity: {
            name: "Muze \u266B",
            type: 2,
            status_display_type: 0,
            details: "Exploring music",
            state: "Idle",
            assets: {
              large_image: DISCORD_MUZE_LOGO_URL,
              large_text: "Muze",
            },
          },
        },
        nonce,
      }),
    );
    return;
  }

  const isPaused = Boolean(payload.paused);
  const thumb = payload.thumbnailUrl?.trim();
  const largeImage =
    thumb && thumb.startsWith("https://") && thumb.length <= 256
      ? thumb
      : safeSid
        ? `https://i.ytimg.com/vi/${safeSid}/hqdefault.jpg`
        : undefined;

  const activity: Record<string, unknown> = {
    name: "Muze \u266B",
    type: 2,
    status_display_type: 1,
    details: clampDiscordField(payload.title, "Listening on Muze"),
    state: formatDiscordArtist(
      payload.artist,
      isPaused,
      payload.positionSec,
      payload.durationSec,
    ),
    assets: largeImage
      ? {
          large_image: largeImage,
          large_text: clampDiscordField(payload.album, "Muze"),
          small_image: DISCORD_MUZE_LOGO_URL,
          small_text: isPaused ? "Paused" : "Muze",
        }
      : {
          large_image: DISCORD_MUZE_LOGO_URL,
          large_text: clampDiscordField(payload.album, "Muze"),
        },
  };
  if (
    !isPaused &&
    typeof payload.startTimestamp === "number" &&
    typeof payload.endTimestamp === "number" &&
    payload.endTimestamp > payload.startTimestamp
  ) {
    activity.timestamps = {
      start: payload.startTimestamp,
      end: payload.endTimestamp,
    };
  }
  if (safeSid) {
    activity.buttons = [
      {
        label: "Listen on YouTube Music",
        url: `https://music.youtube.com/watch?v=${safeSid}`,
      },
    ];
  }

  devDiscordSocket.write(
    encodeDiscordFrame(1, {
      cmd: "SET_ACTIVITY",
      args: { pid: process.pid, activity },
      nonce,
    }),
  );
}

function connectDevDiscordPipe(index = 0): void {
  if (index >= 10) {
    devDiscordConnecting = false;
    return;
  }
  const pipePath =
    process.platform === "win32"
      ? `\\\\.\\pipe\\discord-ipc-${index}`
      : path.join(
          process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || "/tmp",
          `discord-ipc-${index}`,
        );
  const sock = net.createConnection(pipePath);
  let settled = false;

  sock.once("connect", () => {
    sock.write(encodeDiscordFrame(0, { v: 1, client_id: DISCORD_CLIENT_ID }));
  });

  sock.on("data", () => {
    if (!settled) {
      settled = true;
      devDiscordConnecting = false;
      devDiscordSocket = sock;
      devDiscordReady = true;
      if (devDiscordPending) {
        writeDevDiscordActivity(devDiscordPending);
      }
    }
  });

  sock.on("error", () => {
    sock.destroy();
    if (!settled) {
      settled = true;
      connectDevDiscordPipe(index + 1);
    } else if (devDiscordSocket === sock) {
      devDiscordSocket = null;
      devDiscordReady = false;
    }
  });

  sock.on("close", () => {
    if (devDiscordSocket === sock) {
      devDiscordSocket = null;
      devDiscordReady = false;
    }
  });
}

app.post("/api/discord/presence", async (c) => {
  const payload = (await c.req.json().catch(() => ({ active: false }))) as DevDiscordPayload;
  devDiscordPending = payload;
  if (devDiscordSocket && devDiscordReady) {
    writeDevDiscordActivity(payload);
  } else if (payload.active && !devDiscordConnecting) {
    devDiscordConnecting = true;
    connectDevDiscordPipe(0);
  }
  return c.json({ ok: true });
});

app.post("/api/ytm/sync", async (c) => {
  reloadYtmCookieFromDisk();
  if (!isYtMusicAuthenticated()) {
    return c.json({ error: "Sign in to YouTube Music first" }, 401);
  }
  try {
    const sync = await syncYtMusicLibrary();
    return c.json(sync);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to sync YouTube Music library";
    return c.json({ error: message }, 502);
  }
});

reloadYtmCookieFromDisk();
const port = Number(process.env.PORT ?? 3001);
const hostname = process.env.HOST?.trim() || undefined;
if (process.env.MUZE_NO_SERVE !== "1") {
  serve({ fetch: app.fetch, port, ...(hostname ? { hostname } : {}) }, (info) => {
    const boundHost = hostname ?? "localhost";
    console.log(`Muze API listening on http://${boundHost}:${info.port}`);
  });
  // Warm InnerTube + Home feed on boot so first Home open and first play skip cold init
  void getInnertube()
    .then(() => cachedAsync(homeFeedCache, "default", HOME_TTL_MS, 1, getHomeFeedData))
    .catch(() => {});
}
